import "server-only";

import { createHash } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import { makeMoney } from "@/lib/money";
import { supplierProductSchema, vendorListingSchema } from "@/features/schemas";
import { marketplaceCategoryIds } from "@/features/catalog/marketplace-categories";
import { deterministicSupplierProductId, normalizeSupplierProduct } from "./normalization";
import { calculateWebsitePrice, sanitizeCustomerText } from "./providers";
import { assertSupplierCapability, resolveSupplierAdapter } from "./adapters";
import type { SupplierProductResult } from "./adapters";
import type { SupplierProductDocument, VendorListingDocument } from "@/types/firestore";

export const PLATFORM_SOURCING_VENDOR_ID = "buylo-platform-sourcing";
export const SUPPLIER_LISTING_DATA_VERSION = 1;
export type PublicSupplierFilter = "alibaba" | "1688";
export function isPublishableSupplierProduct(result: SupplierProductResult): boolean {
  const hasPrice = Boolean(result.sourcePrice) || result.variants.some((variant) => Boolean(variant.price));
  return Boolean(result.supplierProductId.trim() && result.title.trim() && result.supplierUrl && result.images.length && hasPrice && result.availability !== "unavailable");
}
function slugFor(provider: string, externalId: string): string { return `buylo-${provider}-${createHash("sha256").update(externalId).digest("hex").slice(0, 20)}`; }
function skuFor(provider: string, externalId: string): string { return `BUYLO-${provider.toUpperCase()}-${createHash("sha256").update(externalId).digest("hex").slice(0, 12).toUpperCase()}`; }
function withoutUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutUndefined) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, withoutUndefined(entry)])) as T;
  return value;
}
function customerSellingPrice(price: NonNullable<SupplierProductResult["sourcePrice"]>): NonNullable<SupplierProductResult["sourcePrice"]> {
  const markedUp = calculateWebsitePrice(price);
  const numerator = process.env.BUYLO_CNY_NGN_RATE_NUMERATOR;
  const denominator = process.env.BUYLO_CNY_NGN_RATE_DENOMINATOR;
  if (markedUp.currency !== "CNY" || !numerator || !denominator || !/^\d+$/.test(numerator) || !/^\d+$/.test(denominator) || BigInt(denominator) === 0n) return markedUp;
  const value = (BigInt(markedUp.amountMinor) * BigInt(numerator) + BigInt(denominator) / 2n) / BigInt(denominator);
  const amountMinor = Number(value);
  if (!Number.isSafeInteger(amountMinor)) throw new Error("Configured exchange rate exceeds safe money limits.");
  return makeMoney(amountMinor, "NGN");
}

export async function getVerifiedPlatformListings(supplier?: PublicSupplierFilter): Promise<VendorListingDocument[]> {
  const snapshot = await getFirebaseAdminFirestore().collection("products").where("vendorId", "==", PLATFORM_SOURCING_VENDOR_ID).limit(100).get();
  const candidates = snapshot.docs.map((doc) => {
    const data = doc.data() as VendorListingDocument;
    const title = sanitizeCustomerText(data.title) ?? "Featured BUYLO product";
    return { ...data, id: doc.id, title, description: sanitizeCustomerText(data.description) ?? "Discover this product through BUYLO.", shortDescription: sanitizeCustomerText(data.shortDescription), categoryIds: data.categoryIds.length ? data.categoryIds : marketplaceCategoryIds(title), variantSummaries: data.variantSummaries.map((variant) => ({ ...variant, title: sanitizeCustomerText(variant.title) ?? "Available option" })) };
  }).filter((product) => product.publicationStatus === "published" && product.supplierVerificationStatus === "verified" && product.supplierDataVersion === SUPPLIER_LISTING_DATA_VERSION && (!supplier || product.supplierSource?.supplierId === supplier) && product.images.some((image) => image.url) && !/^(logo|diy|sample|test|custom|packaging|spare part|accessory)$/i.test(product.title.trim()));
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
  const variantSummaries = result.variants.flatMap((variant) => variant.price ? [{ id: variant.id, title: sanitizeCustomerText(variant.name) ?? "Available option", sku: variant.sourceSku ?? `BUYLO-${variant.id}`, price: customerSellingPrice(variant.price), available: variant.available !== false }] : []);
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
    const stableListing = { ...listing, createdAt: existing.exists ? existing.data()?.createdAt ?? now : now };
    const stableSupplierProduct = { ...supplierProduct, createdAt: existingSupplier.exists ? existingSupplier.data()?.createdAt ?? now : now };
    transaction.set(storeRef, { ownerUserId: "system", name: "BUYLO", slug: "buylo", description: "BUYLO curated marketplace selection", countryCode: "NG", settlementCurrency: (price ?? variantSummaries[0].price).currency, status: "active", createdAt: existing.exists ? existing.data()?.createdAt ?? now : now, updatedAt: now }, { merge: true });
    transaction.set(db.collection("supplierProducts").doc(supplierProductId), withoutUndefined({ ...stableSupplierProduct, id: undefined }));
    transaction.set(sourceRef, withoutUndefined({ id: productId, provider, supplierProductId, externalProductId: result.supplierProductId, supplierUrl: result.supplierUrl, canonicalUrl: result.supplierUrl, lastSyncedAt: now, verifiedAt: now, dataVersion: SUPPLIER_LISTING_DATA_VERSION, originalPrice: result.sourcePrice, status: "active", updatedAt: now }));
    transaction.set(productRef, withoutUndefined({ ...stableListing, id: undefined }));
    const nextVariantIds = new Set(result.variants.map((variant) => variant.id));
    existingVariants.docs.filter((variant) => !nextVariantIds.has(variant.id)).forEach((variant) => transaction.delete(variant.ref));
    result.variants.forEach((variant) => transaction.set(productRef.collection("variants").doc(variant.id), withoutUndefined({ sku: variant.sourceSku ?? `BUYLO-${variant.id}`, title: sanitizeCustomerText(variant.name) ?? "Available option", attributes: variant.attributes, sellingPrice: variant.price ? customerSellingPrice(variant.price) : price, status: variant.available === false ? "inactive" : "active", createdAt: now, updatedAt: now })));
  });
  return listing;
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
