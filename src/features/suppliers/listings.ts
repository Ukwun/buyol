import "server-only";

import { createHash } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import { makeMoney } from "@/lib/money";
import { supplierProductSchema, vendorListingSchema } from "@/features/schemas";
import { marketplaceCategoryIds } from "@/features/catalog/marketplace-categories";
import { deterministicSupplierProductId, normalizeSupplierProduct } from "./normalization";
import { calculateWebsitePrice, sanitizeCustomerText } from "./providers";
import type { SupplierProductResult } from "./adapters";
import type { VendorListingDocument } from "@/types/firestore";

export const PLATFORM_SOURCING_VENDOR_ID = "buylo-platform-sourcing";
export const SUPPLIER_LISTING_DATA_VERSION = 1;
export function isPublishableSupplierProduct(result: SupplierProductResult): boolean {
  const hasPrice = Boolean(result.price) || result.variants.some((variant) => Boolean(variant.price));
  return Boolean(result.externalProductId.trim() && result.title.trim() && result.images.length && hasPrice && result.availability !== "unavailable");
}
function slugFor(provider: string, externalId: string): string { return `buylo-${provider}-${createHash("sha256").update(externalId).digest("hex").slice(0, 20)}`; }
function skuFor(provider: string, externalId: string): string { return `BUYLO-${provider.toUpperCase()}-${createHash("sha256").update(externalId).digest("hex").slice(0, 12).toUpperCase()}`; }
function withoutUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutUndefined) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, entry]) => entry !== undefined).map(([key, entry]) => [key, withoutUndefined(entry)])) as T;
  return value;
}
function customerSellingPrice(price: NonNullable<SupplierProductResult["price"]>): NonNullable<SupplierProductResult["price"]> {
  const markedUp = calculateWebsitePrice(price);
  const numerator = process.env.BUYLO_CNY_NGN_RATE_NUMERATOR;
  const denominator = process.env.BUYLO_CNY_NGN_RATE_DENOMINATOR;
  if (markedUp.currency !== "CNY" || !numerator || !denominator || !/^\d+$/.test(numerator) || !/^\d+$/.test(denominator) || BigInt(denominator) === 0n) return markedUp;
  const value = (BigInt(markedUp.amountMinor) * BigInt(numerator) + BigInt(denominator) / 2n) / BigInt(denominator);
  const amountMinor = Number(value);
  if (!Number.isSafeInteger(amountMinor)) throw new Error("Configured exchange rate exceeds safe money limits.");
  return makeMoney(amountMinor, "NGN");
}

export async function getFeaturedPlatformListings(): Promise<VendorListingDocument[]> {
  const snapshot = await getFirebaseAdminFirestore().collection("products").where("vendorId", "==", PLATFORM_SOURCING_VENDOR_ID).limit(100).get();
  const candidates = snapshot.docs.map((doc) => {
    const data = doc.data() as VendorListingDocument;
    const title = sanitizeCustomerText(data.title) ?? "Featured BUYLO product";
    return { ...data, id: doc.id, title, description: sanitizeCustomerText(data.description) ?? "Discover this product through BUYLO.", shortDescription: sanitizeCustomerText(data.shortDescription), categoryIds: data.categoryIds.length ? data.categoryIds : marketplaceCategoryIds(title), variantSummaries: data.variantSummaries.map((variant) => ({ ...variant, title: sanitizeCustomerText(variant.title) ?? "Available option" })) };
  }).filter((product) => product.publicationStatus === "published" && product.supplierVerificationStatus === "verified" && product.supplierDataVersion === SUPPLIER_LISTING_DATA_VERSION && product.images.some((image) => image.url) && !/^(logo|diy|sample|test|custom|packaging|spare part|accessory)$/i.test(product.title.trim()));
  const unique = [...new Map(candidates.flatMap((product) => { const image = product.images.find((item) => item.isPrimary)?.url ?? product.images[0]?.url; return image ? [[image, product] as const] : []; })).values()];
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
  const price = result.price ? customerSellingPrice(result.price) : undefined;
  const variantSummaries = result.variants.flatMap((variant) => variant.price ? [{ id: variant.id, title: sanitizeCustomerText(variant.title ?? variant.externalVariantId) ?? "Available option", sku: variant.sourceSku ?? `BUYLO-${variant.id}`, price: customerSellingPrice(variant.price) }] : []);
  if (!price && !variantSummaries.length) return null;
  const db = getFirebaseAdminFirestore();
  const productId = `source_${createHash("sha256").update(`${provider}:${result.externalProductId}`).digest("hex").slice(0, 40)}`;
  const supplierProductId = deterministicSupplierProductId(provider, result.externalProductId);
  const productRef = db.collection("products").doc(productId);
  const sourceRef = db.collection("internalSupplierListings").doc(productId);
  const now = Timestamp.now();
  const supplierProduct = normalizeSupplierProduct(provider, result);
  const listing: VendorListingDocument = { id: productId, vendorId: PLATFORM_SOURCING_VENDOR_ID, categoryIds, title: result.title, description: result.description ?? "Discover this product through BUYLO.", shortDescription: result.description?.slice(0, 280), brand: "BUYLO", slug: slugFor(provider, result.externalProductId), sku: variantSummaries.length ? undefined : skuFor(provider, result.externalProductId), sellingPrice: price, tags: ["featured", "global selection"], attributes: {}, images: result.images, variantSummaries, inventoryPolicy: "unmanaged", publicationStatus: "published", supplierSource: { supplierId: provider, supplierProductId, syncMode: "full" }, supplierVerificationStatus: "verified", supplierDataVersion: SUPPLIER_LISTING_DATA_VERSION, supplierVerifiedAt: now, createdAt: now, updatedAt: now, publishedAt: now };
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
    transaction.set(sourceRef, withoutUndefined({ id: productId, provider, supplierProductId, externalProductId: result.externalProductId, supplierUrl: result.supplierUrl, canonicalUrl: result.supplierUrl, lastSyncedAt: now, verifiedAt: now, dataVersion: SUPPLIER_LISTING_DATA_VERSION, originalPrice: result.price, status: "active", updatedAt: now }));
    transaction.set(productRef, withoutUndefined({ ...stableListing, id: undefined }));
    const nextVariantIds = new Set(result.variants.map((variant) => variant.id));
    existingVariants.docs.filter((variant) => !nextVariantIds.has(variant.id)).forEach((variant) => transaction.delete(variant.ref));
    result.variants.forEach((variant) => transaction.set(productRef.collection("variants").doc(variant.id), withoutUndefined({ sku: variant.sourceSku ?? `BUYLO-${variant.id}`, title: sanitizeCustomerText(variant.title ?? variant.externalVariantId) ?? "Available option", attributes: variant.attributes, sellingPrice: variant.price ? customerSellingPrice(variant.price) : price, status: variant.availability === "unavailable" ? "inactive" : "active", createdAt: now, updatedAt: now })));
  });
  return listing;
}
