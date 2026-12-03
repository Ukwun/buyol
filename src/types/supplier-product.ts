import type { ProductImage } from "./firestore";
import type { Money } from "./money";

export type SupplierProvider = "alibaba" | "1688" | "temu";

/** Canonical supplier data. All source fields belong to one exact supplier listing. */
export interface SupplierProductVariant {
  id: string;
  externalVariantId: string;
  name: string;
  options: string[];
  price?: Money;
  available?: boolean;
  sourceSku?: string;
  attributes: Record<string, string>;
}

export interface SupplierProduct {
  supplier: SupplierProvider;
  supplierProductId: string;
  supplierUrl: string | null;
  title: string;
  description: string | null;
  images: ProductImage[];
  sourcePrice: Money | null;
  sourcePriceRange?: { min: Money; max: Money };
  variants: SupplierProductVariant[];
  minimumOrderQuantity?: number;
  availability: "available" | "unavailable" | "unknown";
  supplierName?: string;
  lastFetchedAt: string;
  lastVerifiedAt?: string;
  metadata?: Record<string, unknown>;
  /** Derived by BUYLO; never treated as supplier source data. */
  websitePrice?: Money;
}
