import { makeMoney } from "@/lib/money";
import { calculateConfiguredPrice } from "@/lib/pricing";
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

function identifier(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return text(value);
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
  const rawValue = typeof value === "number" && Number.isFinite(value) ? String(value) : text(value);
  const raw = rawValue?.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/)?.[0];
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

function firstNumericPrice(value: unknown): unknown {
  if (typeof value === "number" || typeof value === "string") return value;
  const record = asRecord(value);
  const tiers = Array.isArray(record.tiers) ? record.tiers : [];
  const firstTier = asRecord(tiers[0]);
  if (firstTier.price !== undefined) return firstTier.price;
  const ranges = Array.isArray(record.ranges) ? record.ranges : [];
  const firstRange = asRecord(ranges[0]);
  if (firstRange.price !== undefined) return firstRange.price;
  if (record.value !== undefined) return record.value;
  if (record.amount !== undefined) return record.amount;
  if (record.range !== undefined) return String(record.range).match(/-?\d+(?:\.\d+)?/)?.[0];
  return undefined;
}

function priceFromRecord(raw: Record<string, unknown>, currency: string | undefined): Money | undefined {
  const priceInfo = asRecord(raw.priceInfo);
  const price = firstNumericPrice(raw.price) ?? firstNumericPrice(raw.price_range)?.toString().match(/-?\d+(?:\.\d+)?/)?.[0] ?? raw.price_min ?? raw.min_price ?? priceInfo.price ?? priceInfo.priceInteger;
  return moneyFrom(price, currency);
}

function imageList(value: unknown): ProductImage[] {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return values.flatMap((item, index) => {
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const url = typeof item === "string" ? item : text(record.url ?? record.image_url ?? record.imageURI ?? record.fullPathImageURI ?? record.searchImageURI ?? record.pic_url ?? record.image);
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
  const id = identifier(raw.product_id ?? raw.productId ?? raw.id ?? raw.offer_id ?? raw.offerId ?? raw.item_id) ?? "";
  const title = sanitizeCustomerText(raw.title ?? raw.name ?? raw.subject) ?? "";
  const fallbackCurrency = fallbackProvider === "1688" ? "CNY" : undefined;
  const currency = text(raw.currency ?? raw.price_currency ?? asRecord(raw.price).currency) ?.toUpperCase() ?? fallbackCurrency;
  const price = priceFromRecord(raw, currency);
  const url = text(raw.url ?? raw.product_url ?? raw.productUrl ?? raw.detail_url ?? raw.detailUrl ?? raw.promotionURL);
  const available = raw.in_stock === true || ["available", "in_stock", "instock"].includes(String(raw.availability ?? "").toLowerCase());
  const unavailable = raw.in_stock === false || ["unavailable", "out_of_stock", "sold_out"].includes(String(raw.availability ?? "").toLowerCase());
  const variants: SupplierProductVariant[] = [];
  const rawVariants = Array.isArray(raw.variants) ? raw.variants : Array.isArray(raw.skus) ? raw.skus : [];
  rawVariants.forEach((variant) => {
    const item = asRecord(variant);
    const variantId = identifier(item.variant_id ?? item.sku_id ?? item.id ?? item.sku);
    const rawOptions = item.options ?? item.attributes;
    const options = Array.isArray(rawOptions) ? rawOptions.flatMap((option) => {
      if (typeof option === "string" || typeof option === "number") return [String(option)];
      const optionRecord = asRecord(option);
      return [text(optionRecord.name ?? optionRecord.value)].filter((value): value is string => Boolean(value));
    }) : [];
    const variantName = sanitizeCustomerText(item.title ?? item.name ?? options.join(" / "));
    if (!variantId || !variantName) return;
    const attributes = Object.fromEntries(Object.entries(asRecord(item.attributes)).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    variants.push({ id: variantId, externalVariantId: variantId, name: variantName, options, attributes, sourceSku: text(item.sku ?? item.sku_id), price: priceFromRecord(item, text(item.currency)?.toUpperCase() ?? currency), available: item.stock !== undefined ? Number(item.stock) > 0 : item.in_stock === false ? false : item.in_stock === true ? true : undefined });
  });
  const range = Array.isArray(raw.price_range) ? raw.price_range.map((entry) => moneyFrom(asRecord(entry).price, currency)).filter((value): value is Money => Boolean(value)) : [];
  return { supplier: fallbackProvider, supplierProductId: id, title, description: sanitizeCustomerText(raw.description) ?? null, images: imageList(raw.images ?? raw.image_urls ?? raw.image_url ?? raw.offerPicUrl ?? raw.odPicUrl ?? raw.pic_url ?? raw.image), sourcePrice: price ?? range[0] ?? null, sourcePriceRange: range.length > 1 ? { min: range.reduce((a, b) => a.amountMinor < b.amountMinor ? a : b), max: range.reduce((a, b) => a.amountMinor > b.amountMinor ? a : b) } : undefined, availability: available ? "available" : unavailable ? "unavailable" : "unknown", supplierUrl: url ?? null, variants, lastFetchedAt: new Date().toISOString(), websitePrice: price ? calculateWebsitePrice(price) : undefined, metadata: { provider: fallbackProvider, original: raw } };
}

export function calculateWebsitePrice(price: Money): Money {
  return calculateConfiguredPrice(price).finalCustomerPrice;
}

export function mergeVerifiedSupplierProductDetails(searchResult: SupplierProductResult, detailResult: SupplierProductResult): SupplierProductResult | null {
  if (detailResult.supplier !== searchResult.supplier || !detailResult.supplierProductId || detailResult.supplierProductId !== searchResult.supplierProductId) return null;
  return {
    ...detailResult,
    supplierUrl: detailResult.supplierUrl ?? searchResult.supplierUrl,
    sourcePrice: detailResult.sourcePrice ?? searchResult.sourcePrice,
    variants: detailResult.variants.length ? detailResult.variants : searchResult.variants,
  };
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
