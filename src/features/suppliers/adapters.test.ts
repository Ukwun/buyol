import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { assertSupplierCapability, resolveSupplierAdapter } from "@/features/suppliers/adapters";
import { ali1688ProductResponseSchema, alibabaProductResponseSchema } from "@/features/suppliers/provider-schemas";
import { normalizeSupplierProduct } from "@/features/suppliers/normalization";
import { mergeVerifiedSupplierProductDetails } from "@/features/suppliers/providers";
import type { SupplierProductResult } from "@/features/suppliers/adapters";
import { Ali1688Adapter, AlibabaAdapter } from "@/features/suppliers/providers";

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

  it("only merges detail data for the exact supplier product returned by search", () => {
    const searchResult: SupplierProductResult = {
      supplier: "alibaba", supplierProductId: "product-1", supplierUrl: "https://alibaba.example/product-1",
      title: "Headphones", description: null, images: [], sourcePrice: null, availability: "unknown",
      variants: [], lastFetchedAt: "2026-01-01T00:00:00.000Z",
    };
    const detailResult: SupplierProductResult = {
      ...searchResult, supplierUrl: "https://alibaba.example/canonical-product-1", title: "Canonical headphones",
      images: [{ url: "https://example.com/headphones.jpg", isPrimary: true, sortOrder: 0 }],
    };
    expect(mergeVerifiedSupplierProductDetails(searchResult, detailResult)).toMatchObject({
      supplierProductId: "product-1", title: "Canonical headphones", supplierUrl: detailResult.supplierUrl,
    });
    expect(mergeVerifiedSupplierProductDetails(searchResult, { ...detailResult, supplierProductId: "product-2" })).toBeNull();
    expect(mergeVerifiedSupplierProductDetails(searchResult, { ...detailResult, supplier: "1688" })).toBeNull();
  });

  it("preserves numeric supplier identifiers and omits variants without real labels", async () => {
    vi.stubEnv("APISH_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      products: [{
        product_id: 12345,
        title: "Headphones",
        product_url: "https://alibaba.example/product-12345",
        price: 12.5,
        currency: "NGN",
        variants: [
          { sku: "SKU-1", price: 11.5, currency: "NGN" },
          { id: 22, title: "Blue / Large", price: 12.5, currency: "NGN" },
        ],
      }],
    }), { status: 200, headers: { "content-type": "application/json" } })));
    try {
      const products = await new AlibabaAdapter().searchProducts({ supplierId: "alibaba" }, "headphones");
      expect(products[0]).toMatchObject({
        supplierProductId: "12345",
        variants: [{ id: "22", externalVariantId: "22", name: "Blue / Large" }],
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("normalizes the live API.SH Alibaba and 1688 search shapes", async () => {
    vi.stubEnv("BUYLO_CNY_NGN_RATE_NUMERATOR", "300");
    vi.stubEnv("BUYLO_CNY_NGN_RATE_DENOMINATOR", "1");
    vi.stubEnv("BUYLO_USD_NGN_RATE_NUMERATOR", "150000");
    vi.stubEnv("BUYLO_USD_NGN_RATE_DENOMINATOR", "100");
    vi.stubEnv("BUYLO_CNY_NGN_RATE_SOURCE", "test");
    vi.stubEnv("BUYLO_USD_NGN_RATE_SOURCE", "test");
    vi.stubEnv("APISH_API_KEY", "test-key");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ products: [{ id: "ali-1", title: "Wireless Headphones", url: "https://www.alibaba.com/product-detail/ali-1.html", image: "https://example.com/ali.jpg", images: ["https://example.com/ali.jpg"], price: "US $4.34", currency: "USD" }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ offer_id: "1688-1", title: "耳机 headphones", url: "https://detail.1688.com/offer/1688-1.html", images: ["https://example.com/1688.jpg"], price: "1.7", currency: "CNY" }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const alibaba = await new AlibabaAdapter().searchProducts({ supplierId: "alibaba" }, "headphones");
      const ali1688 = await new Ali1688Adapter().searchProducts({ supplierId: "1688" }, "headphones");
      expect(alibaba[0]).toMatchObject({ supplierProductId: "ali-1", title: "Wireless Headphones", sourcePrice: { amountMinor: 434, currency: "USD" }, images: [{ url: "https://example.com/ali.jpg" }] });
      expect(ali1688[0]).toMatchObject({ supplierProductId: "1688-1", sourcePrice: { amountMinor: 170, currency: "CNY" }, images: [{ url: "https://example.com/1688.jpg" }] });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
