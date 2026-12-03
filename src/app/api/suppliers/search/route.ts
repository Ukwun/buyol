import { NextResponse } from "next/server";
import { z } from "zod";
import { assertRateLimit } from "@/lib/security/rate-limit";
import { assertSupplierCapability, resolveSupplierAdapter } from "@/features/suppliers/adapters";
import { ensurePlatformSupplierListing } from "@/features/suppliers/listings";
import { marketplaceCategoryIds } from "@/features/catalog/marketplace-categories";

const querySchema = z.object({ supplier: z.enum(["alibaba", "1688", "temu"]), q: z.string().trim().min(2).max(120), page: z.coerce.number().int().min(1).max(25).default(1), limit: z.coerce.number().int().min(1).max(40).default(20) });

async function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("Supplier detail timed out.")), milliseconds))]);
}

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
    const canonicalResults = await Promise.all(results.map(async (result) => {
      if (!adapter.getProduct) return result;
      try {
        const reference = input.supplier === "alibaba" ? result.supplierUrl ?? result.externalProductId : result.externalProductId;
        const detail = await withTimeout(adapter.getProduct({ supplierId: input.supplier }, reference), 3_000);
        if (!detail.images.length || !detail.title.trim()) return result;
        return {
          ...result,
          ...detail,
          externalProductId: result.externalProductId,
          price: detail.price ?? result.price,
          variants: detail.variants.length ? detail.variants : result.variants,
          supplierUrl: detail.supplierUrl ?? result.supplierUrl,
          metadata: { ...result.metadata, ...detail.metadata, canonicalDetail: true },
        };
      } catch {
        return result;
      }
    }));
    const persisted = await Promise.allSettled(canonicalResults.map((result) => ensurePlatformSupplierListing(input.supplier, result, marketplaceCategoryIds(result.title))));
    const listings = persisted.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
    const start = (input.page - 1) * input.limit;
    const pagedResults = input.supplier === "temu" ? listings.slice(start, start + input.limit) : listings.slice(0, input.limit);
    return NextResponse.json({ query: input.q, page: input.page, limit: input.limit, results: pagedResults.map((listing) => ({ externalProductId: listing.id, listingId: listing.id, listingSlug: listing.slug, title: listing.title, description: listing.description, images: listing.images, price: listing.sellingPrice, websitePrice: listing.sellingPrice, availability: "available", variants: listing.variantSummaries })), hasMore: input.supplier === "temu" ? listings.length > start + input.limit : listings.length >= input.limit });
  } catch (error) {
    const status = error instanceof z.ZodError ? 400 : error instanceof Error && error.message.startsWith("Too many") ? 429 : 502;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Supplier search failed." }, { status });
  }
}
