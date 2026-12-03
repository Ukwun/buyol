import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { assertSupplierCapability, resolveSupplierAdapter } from "@/features/suppliers/adapters";
import { ali1688ProductResponseSchema, alibabaProductResponseSchema } from "@/features/suppliers/provider-schemas";
import { normalizeSupplierProduct } from "@/features/suppliers/normalization";

describe("supplier adapters", () => {
  it("resolves known providers as explicitly unconfigured", () => {
    const adapter = resolveSupplierAdapter("1688");
    expect(adapter?.provider).toBe("1688");
    expect(adapter?.isConfigured()).toBe(false);
  });
  it("rejects unsupported or unconfigured capabilities", () => {
    expect(() => assertSupplierCapability(resolveSupplierAdapter("alibaba")!, "productDetails")).toThrow("not configured");
    expect(resolveSupplierAdapter("unknown")).toBeNull();
  });

  it("validates provider-specific product identity fields", () => {
    const image = "https://example.com/headphones.jpg";
    expect(ali1688ProductResponseSchema.parse({ offer_id: "offer-1", title: "Headphones", offerPicUrl: image })).toMatchObject({ offer_id: "offer-1", title: "Headphones" });
    expect(alibabaProductResponseSchema.parse({ product_id: "product-1", title: "Headphones", images: [image] })).toMatchObject({ product_id: "product-1", title: "Headphones" });
    const normalized = normalizeSupplierProduct("1688", { supplier: "1688", supplierProductId: "offer-1", supplierUrl: "https://1688.example/offer-1", title: "Headphones", description: "Wireless headphones", images: [{ url: image, isPrimary: true, sortOrder: 0 }], sourcePrice: null, availability: "available", variants: [], lastFetchedAt: new Date().toISOString() });
    expect(normalized.externalProductId).toBe("offer-1");
    expect(normalized.originalTitle).toBe("Headphones");
    expect(normalized.sourceImages[0]?.url).toBe(image);
  });
});
