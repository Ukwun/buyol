import "server-only";

import { Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import { sourcingRequestSchema } from "@/features/schemas";
import { multiplyMoneyByRatio } from "@/lib/money";
import { assertSupplierCapability, resolveSupplierAdapter } from "./adapters";
import type { SourcingRequestDocument } from "@/types/firestore";

export async function createSourcingRequest(customerId: string, rawInput: unknown): Promise<SourcingRequestDocument> {
  const input = sourcingRequestSchema.pick({ supplier: true, externalProductId: true, supplierUrl: true, selectedVariantId: true, quantity: true }).parse(rawInput);
  const adapter = resolveSupplierAdapter(input.supplier);
  if (!adapter?.getProduct) throw new Error("This supplier is unavailable.");
  assertSupplierCapability(adapter, "productDetails");
  const reference = input.supplier === "1688" ? input.externalProductId : input.supplierUrl ?? input.externalProductId;
  const product = await adapter.getProduct({ supplierId: input.supplier }, reference);
  if (product.availability === "unavailable") throw new Error("This supplier product is currently unavailable.");
  const selectedVariant = input.selectedVariantId ? product.variants.find((variant) => variant.id === input.selectedVariantId || variant.externalVariantId === input.selectedVariantId) : undefined;
  if (input.selectedVariantId && !selectedVariant) throw new Error("The selected supplier variant is no longer available.");
  const supplierPrice = selectedVariant?.price ?? product.sourcePrice ?? undefined;
  const websitePrice = supplierPrice ? multiplyMoneyByRatio(supplierPrice, 12, 10, "half-up") : product.websitePrice;
  const now = Timestamp.now();
  const ref = getFirebaseAdminFirestore().collection("sourcingRequests").doc();
  const request: SourcingRequestDocument = { id: ref.id, customerId, supplier: input.supplier, externalProductId: product.supplierProductId, supplierUrl: product.supplierUrl ?? input.supplierUrl ?? undefined, selectedVariantId: selectedVariant?.id, quantity: input.quantity, supplierPriceSnapshot: supplierPrice, websitePriceSnapshot: websitePrice, status: "requested", createdAt: now, updatedAt: now };
  sourcingRequestSchema.parse(request);
  const data = { ...request };
  delete (data as { id?: string }).id;
  await ref.set(data);
  return request;
}
