import { NextResponse } from "next/server";
import { z } from "zod";
import { assertRateLimit } from "@/lib/security/rate-limit";
import { assertSupplierCapability, resolveSupplierAdapter } from "@/features/suppliers/adapters";
import { ensurePlatformSupplierListing, isPublishableSupplierProduct } from "@/features/suppliers/listings";
import { mergeVerifiedSupplierProductDetails } from "@/features/suppliers/providers";
import { marketplaceCategoryIds } from "@/features/catalog/marketplace-categories";

const querySchema = z.object({ supplier: z.enum(["alibaba", "1688", "temu"]), q: z.string().trim().min(2).max(120), page: z.coerce.number().int().min(1).max(25).default(1), limit: z.coerce.number().int().min(1).max(40).default(20) });

export async function GET(request: Request) {
  try {
    const input = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? request.headers.get("x-nf-client-connection-ip") ?? "unknown";
    assertRateLimit(`supplier-search:${address}`, 30, 60_000);
    const adapter = resolveSupplierAdapter(input.supplier);
    if (!adapter) return NextResponse.json({ error: "Supplier is not supported." }, { status: 404 });
    assertSupplierCapability(adapter, "productSearch");
    if (!adapter.searchProducts) return NextResponse.json({ error: "Supplier search is unavailable." }, { status: 501 });
    const results = await adapter.searchProducts({ supplierId: input.supplier }, input.q, input);
    assertSupplierCapability(adapter, "productDetails");
    if (!adapter.getProduct) return NextResponse.json({ error: "Supplier product details are unavailable." }, { status: 501 });
    const getProduct = adapter.getProduct;
    const canonicalFailures: string[] = [];
    const canonicalResults = await Promise.all(results.slice(0, Math.min(input.limit, 8)).map(async (result) => {
      try {
        const reference = input.supplier === "alibaba" ? result.supplierUrl : result.supplierProductId;
        if (!reference) {
          canonicalFailures.push(`${result.supplierProductId}:missing-detail-reference`);
          return null;
        }
        const detail = await getProduct({ supplierId: input.supplier }, reference);
        const canonical = mergeVerifiedSupplierProductDetails(result, detail);
        if (!canonical) {
          canonicalFailures.push(`${result.supplierProductId}:supplier-identity-mismatch`);
          return null;
        }
        // The provider has already performed the search. Do not re-filter the
        // canonical record by Latin-language tokens: 1688 titles may be
        // localized, while the exact supplier identity and canonical detail
        // response are still verified below.
        if (!isPublishableSupplierProduct(canonical)) {
          canonicalFailures.push(`${result.supplierProductId}:missing-title-image-url-or-price`);
          return null;
        }
        return canonical;
      } catch (error) {
        canonicalFailures.push(`${result.supplierProductId}:${error instanceof Error ? error.message : "detail-request-failed"}`);
        return null;
      }
    }));
    const relevantResults = canonicalResults.filter((result): result is NonNullable<typeof result> => result !== null);
    if (canonicalFailures.length) {
      console.error("[supplier-search] canonical detail failures", {
        supplier: input.supplier,
        query: input.q,
        providerResults: results.length,
        canonicalResults: relevantResults.length,
        failures: canonicalFailures.slice(0, 8),
      });
    }
    const persisted = await Promise.allSettled(relevantResults.map((result) => ensurePlatformSupplierListing(input.supplier, result, marketplaceCategoryIds(result.title))));
    const persistenceFailures = persisted.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    if (persistenceFailures.length) {
      console.error("[supplier-search] listing persistence failures", {
        supplier: input.supplier,
        query: input.q,
        providerResults: results.length,
        canonicalResults: relevantResults.length,
        failures: persistenceFailures.map((failure) => failure.reason instanceof Error ? failure.reason.message : "unknown persistence failure"),
      });
    }
    const listings = persisted.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
    const start = (input.page - 1) * input.limit;
    const pagedResults = input.supplier === "temu" ? listings.slice(start, start + input.limit) : listings.slice(0, input.limit);
    return NextResponse.json({ query: input.q, page: input.page, limit: input.limit, results: pagedResults.map((listing) => ({ supplierProductId: listing.supplierSource?.supplierProductId ?? listing.id, listingId: listing.id, listingSlug: listing.slug, title: listing.title, description: listing.description, images: listing.images, sourcePrice: undefined, websitePrice: listing.sellingPrice, availability: "available", variants: listing.variantSummaries })), hasMore: input.supplier === "temu" ? listings.length > start + input.limit : listings.length >= input.limit });
  } catch (error) {
    const status = error instanceof z.ZodError ? 400 : error instanceof Error && error.message.startsWith("Too many") ? 429 : 502;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Supplier search failed." }, { status });
  }
}
