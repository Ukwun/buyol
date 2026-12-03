import { makeMoney, multiplyMoneyByRatio } from "@/lib/money";
import type { ProductImage } from "@/types/firestore";
import type { SupplierProductVariant } from "@/types/supplier-product";
import type { Money } from "@/types/money";
import type { SupplierAdapter, SupplierAdapterContext, SupplierProductResult, SupplierSearchOptions } from "./adapters";
import { ali1688ProductResponseSchema, alibabaProductResponseSchema, validateSupplierEnvelope } from "./provider-schemas";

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

export function sanitizeCustomerText(value: unknown): string | undefined {
  const valueText = text(value);
  if (!valueText) return undefined;
  const cleaned = valueText
    .replace(/[\u3400-\u9fff\uF900-\uFAFF]/g, " ")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || undefined;
}

function decimalToMinor(value: unknown, currency: string | undefined): Money | undefined {
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value) : text(value);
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
  return decimalToMinor(value, code);
}

function imageList(value: unknown): ProductImage[] {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return values.flatMap((item, index) => {
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const url = typeof item === "string" ? item : text(record.url ?? record.image_url ?? record.imageURI ?? record.fullPathImageURI ?? record.searchImageURI ?? record.pic_url);
    return url?.startsWith("http") ? [{ url, sortOrder: index, isPrimary: index === 0 }] : [];
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function itemArray(value: unknown): Record<string, unknown>[] {
  const root = asRecord(value);
  const nested = asRecord(root.data);
  const preferred = [root.products, root.results, root.items, root.offers, nested.products, nested.results, nested.items, nested.offers];
  for (const candidate of preferred) if (Array.isArray(candidate)) return candidate.map(asRecord);
  const visited = new Set<unknown>();
  function find(candidate: unknown, depth: number): Record<string, unknown>[] {
    if (depth > 6 || candidate === null || typeof candidate !== "object" || visited.has(candidate)) return [];
    visited.add(candidate);
    if (Array.isArray(candidate)) {
      const records = candidate.map(asRecord).filter((record) => Object.keys(record).length > 0);
      return records.length ? records : [];
    }
    const record = candidate as Record<string, unknown>;
    for (const key of ["products", "results", "items", "offers", "data", "OFFER"]) {
      const result = find(record[key], depth + 1);
      if (result.length) return result;
    }
    for (const child of Object.values(record)) {
      const result = find(child, depth + 1);
      if (result.length) return result;
    }
    return [];
  }
  return find(value, 0);
}

function productFrom(raw: Record<string, unknown>, fallbackProvider: "alibaba" | "1688" | "temu"): SupplierProductResult {
  if (fallbackProvider === "alibaba") alibabaProductResponseSchema.parse(raw);
  if (fallbackProvider === "1688") ali1688ProductResponseSchema.parse(raw);
  const nestedProduct = asRecord(raw.data);
  if (Object.keys(nestedProduct).length) raw = { ...raw, ...nestedProduct };
  const id = text(raw.product_id ?? raw.productId ?? raw.id ?? raw.offer_id ?? raw.offerId ?? raw.item_id) ?? "";
  const title = sanitizeCustomerText(raw.title ?? raw.name ?? raw.subject) ?? "Featured BUYLO product";
  const fallbackCurrency = fallbackProvider === "1688" ? "CNY" : undefined;
  const priceInfo = asRecord(raw.priceInfo);
  const currency = text(raw.currency ?? raw.price_currency ?? asRecord(raw.price).currency) ?.toUpperCase() ?? fallbackCurrency;
  const priceValue = typeof raw.price === "object" ? asRecord(raw.price).value ?? asRecord(raw.price).amount : raw.price ?? raw.price_min ?? raw.min_price ?? priceInfo.price ?? priceInfo.priceInteger;
  const price = moneyFrom(priceValue, currency);
  const url = text(raw.url ?? raw.product_url ?? raw.productUrl ?? raw.detail_url ?? raw.detailUrl ?? raw.promotionURL);
  const available = raw.in_stock === true || ["available", "in_stock", "instock"].includes(String(raw.availability ?? "").toLowerCase());
  const unavailable = raw.in_stock === false || ["unavailable", "out_of_stock", "sold_out"].includes(String(raw.availability ?? "").toLowerCase());
  const variants: SupplierProductVariant[] = [];
  const rawVariants = Array.isArray(raw.variants) ? raw.variants : Array.isArray(raw.options) ? raw.options : [];
  rawVariants.forEach((variant, index) => {
    const item = asRecord(variant);
    const variantId = text(item.id ?? item.variant_id ?? item.sku) ?? `variant-${index + 1}`;
    const variantName = sanitizeCustomerText(item.title ?? item.name) ?? variantId;
    const options = Array.isArray(item.options) ? item.options.filter((option): option is string => typeof option === "string") : [];
    variants.push({ id: variantId, externalVariantId: text(item.variant_id ?? item.id ?? item.sku) ?? variantId, name: variantName, options, attributes: asRecord(item.attributes) as Record<string, string>, sourceSku: text(item.sku), price: moneyFrom(item.price, item.currency ?? currency), available: item.in_stock === false ? false : item.in_stock === true ? true : undefined });
  });
  return { supplier: fallbackProvider, supplierProductId: id || url || title, title, description: sanitizeCustomerText(raw.description) ?? null, images: imageList(raw.images ?? raw.image_urls ?? raw.image_url ?? raw.offerPicUrl ?? raw.odPicUrl ?? raw.pic_url), sourcePrice: price ?? null, availability: available ? "available" : unavailable ? "unavailable" : "unknown", supplierUrl: url ?? null, variants, lastFetchedAt: new Date().toISOString(), websitePrice: price ? calculateWebsitePrice(price) : undefined, metadata: { provider: fallbackProvider, original: raw } };
}

export function calculateWebsitePrice(price: Money): Money {
  const configured = Number.parseInt(process.env.SUPPLIER_PRICE_MARKUP_BPS ?? "2000", 10);
  const markupBps = Number.isSafeInteger(configured) && configured >= 0 && configured <= 100_000 ? configured : 2_000;
  return multiplyMoneyByRatio(price, 10_000 + markupBps, 10_000, "half-up");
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
    validateSupplierEnvelope(body);
    return itemArray(body).map((item) => productFrom(item, this.provider));
  }
  async getProduct(_context: SupplierAdapterContext, externalProductId: string): Promise<SupplierProductResult> {
    const key = apiKey("APISH_API_KEY"); if (!key) throw new Error(`${this.provider} integration is not configured.`);
    const body = await fetchJson(this.detailUrl(externalProductId).toString(), { headers: { "x-api-key": key, accept: "application/json" } });
    validateSupplierEnvelope(body);
    return productFrom(detailRecord(body), this.provider);
  }
}

export class AlibabaAdapter extends ApiShAdapter {
  readonly provider = "alibaba" as const;
  protected searchPath(): string { return "/alibaba/v1/search"; }
  protected detailUrl(externalProductId: string): URL { const url = new URL(`${API_SH_BASE}/alibaba/v1/product`); url.searchParams.set("url", externalProductId); return url; }
}

export class Ali1688Adapter extends ApiShAdapter {
  readonly provider = "1688" as const;
  protected searchPath(): string { return "/1688/v1/search"; }
  protected detailUrl(externalProductId: string): URL { const url = new URL(`${API_SH_BASE}/1688/v1/product`); url.searchParams.set("offer_id", externalProductId); return url; }
}

export const Adapter1688 = Ali1688Adapter;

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
