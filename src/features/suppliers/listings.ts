import "server-only";

import { createHash } from "node:crypto";
import { QuerySnapshot, Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import { calculateConfiguredPrice } from "@/lib/pricing";
import { supplierProductSchema, vendorListingSchema } from "@/features/schemas";
import { marketplaceCategoryIds } from "@/features/catalog/marketplace-categories";
import { deterministicSupplierProductId, normalizeSupplierProduct } from "./normalization";
import { mergeVerifiedSupplierProductDetails, sanitizeCustomerText } from "./providers";
import { assertSupplierCapability, resolveSupplierAdapter } from "./adapters";
import type { SupplierProductResult } from "./adapters";
import type { SupplierProductDocument, VendorListingDocument } from "@/types/firestore";

export const PLATFORM_SOURCING_VENDOR_ID = "buylo-platform-sourcing";
// Bump this whenever provider normalization changes. Older records are hidden
// until they are rebuilt from one canonical supplier-detail response.
export const SUPPLIER_LISTING_DATA_VERSION = 2;
export type PublicSupplierFilter = "alibaba" | "1688";
export function isPublishableSupplierProduct(result: SupplierProductResult): boolean {
  const hasPrice = Boolean(result.sourcePrice) || result.variants.some((variant) => Boolean(variant.price));
  return Boolean(result.supplierProductId.trim() && result.title.trim() && result.supplierUrl && result.images.length && hasPrice && result.availability !== "unavailable");
}

let storefrontRefresh: Promise<void> | undefined;

async function rebuildStalePlatformListings(snapshot: QuerySnapshot): Promise<void> {
  const db = getFirebaseAdminFirestore();
  const stale = snapshot.docs.filter((doc) => {
    const data = doc.data() as VendorListingDocument;
    return data.supplierVerificationStatus === "verified" && data.supplierDataVersion !== SUPPLIER_LISTING_DATA_VERSION && data.supplierSource?.supplierId && (data.supplierSource.supplierId === "1688" || data.supplierSource.supplierId === "alibaba");
  }).slice(0, 12);
  if (!stale.length) return;
  const sourceSnapshots = await db.getAll(...stale.map((doc) => db.collection("internalSupplierListings").doc(doc.id)));
  for (let index = 0; index < stale.length; index += 1) {
    const source = sourceSnapshots[index].data() as { provider?: "1688" | "alibaba"; externalProductId?: string } | undefined;
    if (!source?.provider || !source.externalProductId) continue;
    try {
      const adapter = resolveSupplierAdapter(source.provider);
      if (!adapter?.getProduct) continue;
      assertSupplierCapability(adapter, "productDetails");
      const detail = await adapter.getProduct({ supplierId: source.provider }, source.externalProductId);
      if (detail.supplierProductId !== source.externalProductId || !isPublishableSupplierProduct(detail)) continue;
      const oldProduct = stale[index].data() as VendorListingDocument;
      await ensurePlatformSupplierListing(source.provider, detail, oldProduct.categoryIds);
    } catch (error) {
      console.error("[supplier-migration] stale listing rebuild failed", { productId: stale[index].id, provider: source.provider, error: error instanceof Error ? error.message : "unknown error" });
    }
  }
}

async function refreshStorefrontCatalogue(): Promise<void> {
  if (storefrontRefresh) return storefrontRefresh;
  storefrontRefresh = (async () => {
    const queries = ["wireless headphones", "smart watch", "sneakers", "handbag"];
    for (const provider of ["1688", "alibaba"] as const) for (const query of queries) {
      try { await ingestSupplierCatalogueBatch(provider, query, 1, 4); }
      catch (error) { console.error("[supplier-storefront] provider refresh unavailable", { provider, query, error: error instanceof Error ? error.message : "unknown error" }); }
    }
  })().finally(() => { storefrontRefresh = undefined; });
  return storefrontRefresh;
}
function slugFor(provider: string, externalId: string): string { return `buylo-${provider}-${createHash("sha256").update(externalId).digest("hex").slice(0, 20)}`; }
function skuFor(provider: string, externalId: string): string { return `BUYLO-${provider.toUpperCase()}-${createHash("sha256").update(externalId).digest("hex").slice(0, 12).toUpperCase()}`; }
function withoutUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutUndefined) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, withoutUndefined(entry)])) as T;
  return value;
}
function customerSellingPrice(price: NonNullable<SupplierProductResult["sourcePrice"]>): NonNullable<SupplierProductResult["sourcePrice"]> {
  return calculateConfiguredPrice(price).finalCustomerPrice;
}

function publishableVariants(variants: SupplierProductResult["variants"]): Array<SupplierProductResult["variants"][number] & { price: NonNullable<SupplierProductResult["sourcePrice"]> }> {
  const result: Array<SupplierProductResult["variants"][number] & { price: NonNullable<SupplierProductResult["sourcePrice"]> }> = [];
  for (const variant of variants) {
    const title = sanitizeCustomerText(variant.name);
    if (!variant.id.trim() || !title || !variant.price) continue;
    result.push({ ...variant, name: title, price: variant.price });
  }
  return result;
}

export async function getVerifiedPlatformListings(supplier?: PublicSupplierFilter): Promise<VendorListingDocument[]> {
  const db = getFirebaseAdminFirestore();
  const readCandidates = (snapshot: QuerySnapshot): VendorListingDocument[] => snapshot.docs.flatMap((doc) => {
    const data = doc.data() as VendorListingDocument;
    const title = sanitizeCustomerText(data.title);
    if (!title) return [];
    return [{
      ...data,
      id: doc.id,
      title,
      description: sanitizeCustomerText(data.description) ?? "",
      shortDescription: sanitizeCustomerText(data.shortDescription),
      categoryIds: Array.isArray(data.categoryIds) && data.categoryIds.length ? data.categoryIds : marketplaceCategoryIds(title),
      variantSummaries: (Array.isArray(data.variantSummaries) ? data.variantSummaries : []).flatMap((variant) => {
        const variantTitle = sanitizeCustomerText(variant.title);
        return variantTitle ? [{ ...variant, title: variantTitle }] : [];
      }),
    }];
  }).filter((product) => product.publicationStatus === "published" && product.supplierVerificationStatus === "verified" && product.supplierDataVersion === SUPPLIER_LISTING_DATA_VERSION && (!supplier || product.supplierSource?.supplierId === supplier) && product.images.some((image) => image.url) && !/^(logo|diy|sample|test|custom|packaging|spare part|accessory)$/i.test(product.title.trim()));

  let snapshot = await db.collection("products").where("vendorId", "==", PLATFORM_SOURCING_VENDOR_ID).limit(100).get();
  let candidates = readCandidates(snapshot);
  if (!candidates.length) {
    await rebuildStalePlatformListings(snapshot);
    snapshot = await db.collection("products").where("vendorId", "==", PLATFORM_SOURCING_VENDOR_ID).limit(100).get();
    candidates = readCandidates(snapshot);
  }
  if (!candidates.length) {
    await refreshStorefrontCatalogue();
    snapshot = await db.collection("products").where("vendorId", "==", PLATFORM_SOURCING_VENDOR_ID).limit(100).get();
    candidates = readCandidates(snapshot);
  }
  return candidates;
}

export async function getFeaturedPlatformListings(): Promise<VendorListingDocument[]> {
  const candidates = await getVerifiedPlatformListings();
  const unique = [...new Map(candidates.map((product) => [product.id, product] as const)).values()];
  const categoryOrder = [...new Set(unique.flatMap((product) => product.categoryIds))].sort();
  const selected: VendorListingDocument[] = [];
  const categoryCounts = new Map<string, number>();
  for (const categoryId of categoryOrder) {
    const match = unique.filter((product) => product.categoryIds.includes(categoryId) && (categoryCounts.get(categoryId) ?? 0) < 2 && !selected.some((item) => item.id === product.id)).sort((left, right) => `${left.title}:${left.id}`.localeCompare(`${right.title}:${right.id}`))[0];
    if (match) categoryCounts.set(categoryId, (categoryCounts.get(categoryId) ?? 0) + 1);
    if (match) selected.push(match);
  }
  return [...selected, ...unique.filter((product) => !selected.some((item) => item.id === product.id) && (categoryCounts.get(product.categoryIds[0] ?? "featured") ?? 0) < 2).sort((left, right) => `${left.title}:${left.id}`.localeCompare(`${right.title}:${right.id}`))].slice(0, 12);
}

export async function ensurePlatformSupplierListing(provider: string, result: SupplierProductResult, categoryIds = marketplaceCategoryIds(`${result.title} ${result.description ?? ""}`)): Promise<VendorListingDocument | null> {
  if (!isPublishableSupplierProduct(result)) return null;
  const price = result.sourcePrice ? customerSellingPrice(result.sourcePrice) : undefined;
  const validVariants = publishableVariants(result.variants);
  const variantSummaries = validVariants.map((variant) => ({ id: variant.id, title: variant.name, sku: variant.sourceSku ?? `BUYLO-${variant.id}`, price: customerSellingPrice(variant.price), available: variant.available !== false }));
  if (!price && !variantSummaries.length) return null;
  const db = getFirebaseAdminFirestore();
  const productId = `source_${createHash("sha256").update(`${provider}:${result.supplierProductId}`).digest("hex").slice(0, 40)}`;
  const supplierProductId = deterministicSupplierProductId(provider, result.supplierProductId);
  const productRef = db.collection("products").doc(productId);
  const sourceRef = db.collection("internalSupplierListings").doc(productId);
  const now = Timestamp.now();
  const supplierProduct = normalizeSupplierProduct(provider, result);
  const listing: VendorListingDocument = { id: productId, vendorId: PLATFORM_SOURCING_VENDOR_ID, categoryIds, title: result.title, description: result.description ?? "", shortDescription: result.description?.slice(0, 280), brand: "BUYLO", slug: slugFor(provider, result.supplierProductId), sku: variantSummaries.length ? undefined : skuFor(provider, result.supplierProductId), sellingPrice: price, tags: ["featured", "global selection"], attributes: {}, images: result.images, variantSummaries, inventoryPolicy: "unmanaged", publicationStatus: "published", supplierSource: { supplierId: provider, supplierProductId, syncMode: "full" }, supplierVerificationStatus: "verified", supplierDataVersion: SUPPLIER_LISTING_DATA_VERSION, supplierVerifiedAt: now, createdAt: now, updatedAt: now, publishedAt: now };
  vendorListingSchema.parse(listing); supplierProductSchema.parse(supplierProduct);
  const storeRef = db.collection("vendorStores").doc(PLATFORM_SOURCING_VENDOR_ID);
  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(productRef);
    const existingSupplier = await transaction.get(db.collection("supplierProducts").doc(supplierProductId));
    const existingVariants = await transaction.get(productRef.collection("variants"));
    const existingSupplierVariants = await transaction.get(db.collection("supplierProducts").doc(supplierProductId).collection("variants"));
    const stableListing = { ...listing, createdAt: existing.exists ? existing.data()?.createdAt ?? now : now };
    const stableSupplierProduct = { ...supplierProduct, createdAt: existingSupplier.exists ? existingSupplier.data()?.createdAt ?? now : now };
    transaction.set(storeRef, { ownerUserId: "system", name: "BUYLO", slug: "buylo", description: "BUYLO curated marketplace selection", countryCode: "NG", settlementCurrency: (price ?? variantSummaries[0].price).currency, status: "active", createdAt: existing.exists ? existing.data()?.createdAt ?? now : now, updatedAt: now }, { merge: true });
    transaction.set(db.collection("supplierProducts").doc(supplierProductId), withoutUndefined({ ...stableSupplierProduct, id: undefined }));
    transaction.set(sourceRef, withoutUndefined({ id: productId, provider, supplierProductId, externalProductId: result.supplierProductId, supplierUrl: result.supplierUrl, canonicalUrl: result.supplierUrl, lastSyncedAt: now, verifiedAt: now, dataVersion: SUPPLIER_LISTING_DATA_VERSION, originalPrice: result.sourcePrice, status: "active", updatedAt: now }));
    transaction.set(productRef, withoutUndefined({ ...stableListing, id: undefined }));
    const nextVariantIds = new Set(validVariants.map((variant) => variant.id));
    existingVariants.docs.filter((variant) => !nextVariantIds.has(variant.id)).forEach((variant) => transaction.delete(variant.ref));
    existingSupplierVariants.docs.filter((variant) => !nextVariantIds.has(variant.id)).forEach((variant) => transaction.delete(variant.ref));
    validVariants.forEach((variant) => transaction.set(productRef.collection("variants").doc(variant.id), withoutUndefined({ sku: variant.sourceSku ?? `BUYLO-${variant.id}`, title: variant.name, attributes: variant.attributes, sellingPrice: customerSellingPrice(variant.price), status: variant.available === false ? "inactive" : "active", createdAt: now, updatedAt: now })));
    validVariants.forEach((variant) => transaction.set(db.collection("supplierProducts").doc(supplierProductId).collection("variants").doc(variant.id), withoutUndefined({ externalVariantId: variant.externalVariantId, name: variant.name, options: variant.options, sourceSku: variant.sourceSku, price: variant.price, available: variant.available, updatedAt: now })));
  });
  return listing;
}

export async function ingestSupplierCatalogueBatch(provider: "1688" | "alibaba", query: string, page: number, limit = 12): Promise<{ provider: string; query: string; page: number; fetched: number; published: number; skipped: number }> {
  const adapter = resolveSupplierAdapter(provider);
  if (!adapter?.searchProducts || !adapter.getProduct) throw new Error(`${provider} catalogue integration is unavailable.`);
  assertSupplierCapability(adapter, "productSearch");
  assertSupplierCapability(adapter, "productDetails");
  const results = await adapter.searchProducts({ supplierId: provider }, query, { page, limit });
  let published = 0;
  for (const result of results.slice(0, limit)) {
    const reference = provider === "alibaba" ? result.supplierUrl : result.supplierProductId;
    if (!reference) continue;
    try {
      const detail = await adapter.getProduct({ supplierId: provider }, reference);
      const canonical = mergeVerifiedSupplierProductDetails(result, detail);
      if (canonical && isPublishableSupplierProduct(canonical) && await ensurePlatformSupplierListing(provider, canonical, marketplaceCategoryIds(canonical.title))) published += 1;
    } catch (error) {
      console.error("[supplier-ingestion] canonical product skipped", { provider, query, page, productId: result.supplierProductId, error: error instanceof Error ? error.message : "unknown error" });
    }
  }
  return { provider, query, page, fetched: results.length, published, skipped: Math.max(0, results.length - published) };
}

const SUPPLIER_DATA_STALE_MS = 30 * 60 * 1000;

export async function getSupplierProductForListing(listing: VendorListingDocument): Promise<SupplierProductDocument | null> {
  const supplierProductId = listing.supplierSource?.supplierProductId;
  if (!supplierProductId) return null;
  const snapshot = await getFirebaseAdminFirestore().collection("supplierProducts").doc(supplierProductId).get();
  return snapshot.exists ? ({ id: snapshot.id, ...snapshot.data() } as SupplierProductDocument) : null;
}

export async function refreshPlatformSupplierListing(product: VendorListingDocument): Promise<VendorListingDocument> {
  if (product.vendorId !== PLATFORM_SOURCING_VENDOR_ID || !product.supplierSource) return product;
  const sourceSnapshot = await getFirebaseAdminFirestore().collection("internalSupplierListings").doc(product.id).get();
  const source = sourceSnapshot.data() as { provider?: string; externalProductId?: string; lastSyncedAt?: Timestamp } | undefined;
  if (!source?.provider || !source.externalProductId || (source.lastSyncedAt?.toMillis() ?? 0) > Date.now() - SUPPLIER_DATA_STALE_MS) return product;
  const adapter = resolveSupplierAdapter(source.provider);
  if (!adapter?.getProduct) throw new Error("Supplier detail refresh is unavailable.");
  assertSupplierCapability(adapter, "productDetails");
  const result = await adapter.getProduct({ supplierId: source.provider }, source.externalProductId);
  if (result.supplierProductId !== source.externalProductId) throw new Error("Supplier identity changed during refresh.");
  return (await ensurePlatformSupplierListing(source.provider, result, product.categoryIds)) ?? product;
}
