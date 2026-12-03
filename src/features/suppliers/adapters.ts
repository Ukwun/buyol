import type { ProductImage, SupplierVariantDocument } from "@/types/firestore";
import type { Money } from "@/types/money";
import { Ali1688Adapter, AlibabaAdapter, TemuAdapter } from "./providers";

export type SupplierCapability = "productSearch" | "productDetails" | "pricing" | "inventory" | "procurement" | "fulfillment";
export type SupplierAdapterErrorCode = "not-configured" | "unsupported" | "rate-limited" | "provider-error" | "invalid-response";

export interface SupplierAdapterContext { supplierId: string; credentials?: Record<string, string>; }
export interface SupplierSearchOptions { page?: number; limit?: number; }
export interface SupplierProductResult {
  externalProductId: string;
  title: string;
  description?: string;
  images: ProductImage[];
  price?: Money;
  availability: "available" | "unavailable" | "unknown";
  supplierUrl?: string;
  variants: SupplierVariantDocument[];
  metadata?: Record<string, unknown>;
  websitePrice?: Money;
}
export interface SupplierAdapter {
  provider: "1688" | "alibaba" | "temu" | "custom";
  capabilities: readonly SupplierCapability[];
  isConfigured(): boolean;
  searchProducts?(context: SupplierAdapterContext, query: string, options?: SupplierSearchOptions): Promise<SupplierProductResult[]>;
  getProduct?(context: SupplierAdapterContext, externalProductId: string): Promise<SupplierProductResult>;
  getPrice?(context: SupplierAdapterContext, externalProductId: string): Promise<Money | undefined>;
  getAvailability?(context: SupplierAdapterContext, externalProductId: string): Promise<SupplierProductResult["availability"]>;
}

const adapters: Record<string, SupplierAdapter> = {
  "1688": new Ali1688Adapter(),
  alibaba: new AlibabaAdapter(),
  temu: new TemuAdapter(),
};

export function registerSupplierAdapter(adapter: SupplierAdapter): void { adapters[adapter.provider] = adapter; }
export function resolveSupplierAdapter(provider: string): SupplierAdapter | null { return adapters[provider] ?? null; }
export function assertSupplierCapability(adapter: SupplierAdapter, capability: SupplierCapability): void {
  if (!adapter.isConfigured()) throw new Error(`${adapter.provider} integration is not configured.`);
  if (!adapter.capabilities.includes(capability)) throw new Error(`${adapter.provider} does not support ${capability}.`);
}
