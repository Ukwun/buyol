export { assertSupplierCapability, registerSupplierAdapter, resolveSupplierAdapter } from "./adapters";
export type { SupplierAdapter, SupplierAdapterContext, SupplierCapability, SupplierProductResult } from "./adapters";
export type { SupplierProduct, SupplierProductVariant, SupplierProvider } from "@/types/supplier-product";
export { deterministicSupplierProductId, normalizeSupplierProduct } from "./normalization";
