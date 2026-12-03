import { Timestamp } from "firebase-admin/firestore";
import { makeMoney, multiplyMoneyByRatio } from "@/lib/money";
import type { ProductImage, SupplierVariantDocument } from "@/types/firestore";
import type { Money } from "@/types/money";
import type { SupplierAdapter, SupplierAdapterContext, SupplierProductResult, SupplierSearchOptions } from "./adapters";

const API_SH_BASE = "https://api.api.sh";
const EVERYINFRA_BASE = "https://api.everyinfra.com/api/v1/social";
const REQUEST_TIMEOUT_MS = 15_000;

function apiKey(name: "APISH_API_KEY" | "EVERYINFRA_API_KEY"): string | undefined {
  if (typeof window !== "undefined") throw new Error("Supplier credentials are server-only.");
  const value = process.env[name]?.trim();
  return value || undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function decimalToMinor(value: unknown, currency: string | undefined): Money | undefined {
  const raw = text(value);
  if (!raw || !currency) return undefined;
  const normalizedCurrency = currency.toUpperCase();
  try {
    const [whole, fraction = ""] = raw.split(".");
    const decimals = normalizedCurrency === "JPY" || normalizedCurrency === "KRW" ? 0 : normalizedCurrency === "KWD" ? 3 : 2;
    const padded = `${fraction}${"0".repeat(decimals)}`.slice(0, decimals);
    return makeMoney(Number(BigInt(whole) * (10n ** BigInt(decimals)) + BigInt(padded || "0")), normalizedCurrency);
  } catch {
    return undefined;
  }
}

function moneyFrom(value: unknown, currency: unknown): Money | undefined {
  const code = text(currency)?.toUpperCase();
  if (!code) return undefined;
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    try { return makeMoney(value, code); } catch { return undefined; }
  }
  return decimalToMinor(value, code);
}

function imageList(value: unknown): ProductImage[] {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return values.flatMap((item, index) => {
    const url = typeof item === "string" ? item : item && typeof item === "object" ? text((item as Record<string, unknown>).url ?? (item as Record<string, unknown>).image_url) : undefined;
    return url?.startsWith("http") ? [{ url, sortOrder: index, isPrimary: index === 0 }] : [];
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function itemArray(value: unknown): Record<string, unknown>[] {
  const root = asRecord(value);
  const candidates = [root.products, root.results, root.items, root.data, value];
  for (const candidate of candidates) if (Array.isArray(candidate)) return candidate.map(asRecord);
  return [];
}

function productFrom(raw: Record<string, unknown>, fallbackProvider: string): SupplierProductResult {
  const id = text(raw.product_id ?? raw.productId ?? raw.id ?? raw.offer_id ?? raw.offerId ?? raw.item_id) ?? "";
  const title = text(raw.title ?? raw.name ?? raw.subject) ?? "Untitled supplier product";
  const currency = text(raw.currency ?? raw.price_currency ?? asRecord(raw.price).currency)?.toUpperCase();
  const priceValue = typeof raw.price === "object" ? asRecord(raw.price).value ?? asRecord(raw.price).amount : raw.price ?? raw.price_min ?? raw.min_price;
  const price = moneyFrom(priceValue, currency);
  const url = text(raw.url ?? raw.product_url ?? raw.productUrl ?? raw.detail_url);
  const available = raw.in_stock === true || ["available", "in_stock", "instock"].includes(String(raw.availability ?? "").toLowerCase());
  const unavailable = raw.in_stock === false || ["unavailable", "out_of_stock", "sold_out"].includes(String(raw.availability ?? "").toLowerCase());
  const variants: SupplierVariantDocument[] = [];
  const rawVariants = Array.isArray(raw.variants) ? raw.variants : Array.isArray(raw.options) ? raw.options : [];
  rawVariants.forEach((variant, index) => {
    const item = asRecord(variant);
    variants.push({ id: text(item.id ?? item.variant_id ?? item.sku) ?? `variant-${index + 1}`, externalVariantId: text(item.variant_id ?? item.id ?? item.sku) ?? `variant-${index + 1}`, title: text(item.title ?? item.name), attributes: asRecord(item.attributes) as Record<string, string>, sourceSku: text(item.sku), price: moneyFrom(item.price, item.currency ?? currency), availability: item.in_stock === false ? "unavailable" : "unknown", updatedAt: Timestamp.now() });
  });
  return { externalProductId: id || url || title, title, description: text(raw.description), images: imageList(raw.images ?? raw.image_urls ?? raw.image_url), price, websitePrice: price ? calculateWebsitePrice(price) : undefined, availability: available ? "available" : unavailable ? "unavailable" : "unknown", supplierUrl: url, variants, metadata: { provider: fallbackProvider, original: raw } };
}

function calculateWebsitePrice(price: Money): Money {
  const configured = Number.parseInt(process.env.SUPPLIER_PRICE_DISCOUNT_BPS ?? "2000", 10);
  const discountBps = Number.isSafeInteger(configured) && configured >= 0 && configured <= 10_000 ? configured : 2_000;
  return multiplyMoneyByRatio(price, 10_000 - discountBps, 10_000, "half-up");
}

function detailRecord(body: unknown): Record<string, unknown> {
  const root = asRecord(body);
  return asRecord(root.product ?? root.data ?? body);
}

async function fetchJson(url: string, init: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const error = new Error(`Supplier provider returned HTTP ${response.status}.`);
      (error as Error & { status?: number }).status = response.status;
      throw error;
    }
    return body;
  } finally { clearTimeout(timer); }
}

abstract class ApiShAdapter implements SupplierAdapter {
  abstract readonly provider: "1688" | "alibaba";
  readonly capabilities = ["productSearch", "productDetails", "pricing", "inventory"] as const;
  isConfigured(): boolean { return Boolean(apiKey("APISH_API_KEY")); }
  protected abstract searchPath(): string;
  protected abstract detailUrl(externalProductId: string): URL;
  async searchProducts(_context: SupplierAdapterContext, query: string, options?: SupplierSearchOptions): Promise<SupplierProductResult[]> {
    const key = apiKey("APISH_API_KEY"); if (!key) throw new Error(`${this.provider} integration is not configured.`);
    const url = new URL(`${API_SH_BASE}${this.searchPath()}`); url.searchParams.set("q", query);
    if (options?.page && options.page > 1) url.searchParams.set("page", String(options.page));
    const body = await fetchJson(url.toString(), { headers: { "x-api-key": key, accept: "application/json" } });
    return itemArray(body).map((item) => productFrom(item, this.provider));
  }
  async getProduct(_context: SupplierAdapterContext, externalProductId: string): Promise<SupplierProductResult> {
    const key = apiKey("APISH_API_KEY"); if (!key) throw new Error(`${this.provider} integration is not configured.`);
    const body = await fetchJson(this.detailUrl(externalProductId).toString(), { headers: { "x-api-key": key, accept: "application/json" } });
    return productFrom(detailRecord(body), this.provider);
  }
}

export class AlibabaAdapter extends ApiShAdapter {
  readonly provider = "alibaba" as const;
  protected searchPath(): string { return "/alibaba/v1/search"; }
  protected detailUrl(externalProductId: string): URL { const url = new URL(`${API_SH_BASE}/alibaba/v1/product`); url.searchParams.set("url", externalProductId); return url; }
}

export class Adapter1688 extends ApiShAdapter {
  readonly provider = "1688" as const;
  protected searchPath(): string { return "/1688/v1/search"; }
  protected detailUrl(externalProductId: string): URL { const url = new URL(`${API_SH_BASE}/1688/v1/product`); url.searchParams.set("offer_id", externalProductId); return url; }
}

export class TemuAdapter implements SupplierAdapter {
  readonly provider = "temu" as const;
  readonly capabilities = ["productSearch", "productDetails", "pricing", "inventory"] as const;
  isConfigured(): boolean { return Boolean(apiKey("EVERYINFRA_API_KEY")); }
  private async call(action: "search" | "profile", params: Record<string, string>): Promise<unknown> {
    const key = apiKey("EVERYINFRA_API_KEY"); if (!key) throw new Error("temu integration is not configured.");
    return fetchJson(EVERYINFRA_BASE, { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ platform: "temu", action, params }) });
  }
  async searchProducts(_context: SupplierAdapterContext, query: string): Promise<SupplierProductResult[]> { const body = await this.call("search", { keyword: query }); return itemArray(body).map((item) => productFrom(item, this.provider)); }
  async getProduct(_context: SupplierAdapterContext, externalProductId: string): Promise<SupplierProductResult> { const body = await this.call("profile", { url: externalProductId }); return productFrom(detailRecord(body), this.provider); }
}

export function registerBuiltInSupplierAdapters(register: (adapter: SupplierAdapter) => void): void {
  register(new AlibabaAdapter()); register(new Adapter1688()); register(new TemuAdapter());
}
