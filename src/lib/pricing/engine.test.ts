import { afterEach, describe, expect, it, vi } from "vitest";
import { makeMoney } from "@/lib/money";
import type { Money } from "@/types/money";
import { calculatePrice, pricingAssumptionsFromEnvironment, type PricingCostAssumptions } from "./engine";

const assumptions: PricingCostAssumptions = {
  targetCurrency: "NGN",
  internationalShipping: makeMoney(1_000, "NGN"),
  customsBps: 500,
  localDelivery: makeMoney(500, "NGN"),
  paymentProcessingBps: 150,
  paymentProcessingFixed: makeMoney(100, "NGN"),
  operatingCostBps: 500,
  requiredProfitMarginBps: 2_000,
  minimumProfitMarginBps: 500,
  promotionDiscountBps: 2_000,
  exchangeRates: [{ baseCurrency: "CNY" as Money["currency"], quoteCurrency: "NGN" as Money["currency"], rateNumerator: "300", rateDenominator: "1", capturedAt: { seconds: 1, nanoseconds: 0 }, source: "test", roundingMode: "half-up" as const }],
};

describe("pricing engine", () => {
  it("separates landed cost, standard price and promotional price", () => {
    const result = calculatePrice(makeMoney(100, "CNY"), assumptions);
    expect(result.convertedSupplierPrice).toEqual(makeMoney(30_000, "NGN"));
    expect(result.estimatedLandedCost.amountMinor).toBeGreaterThan(result.convertedSupplierPrice.amountMinor);
    expect(result.standardSellingPrice.amountMinor).toBeGreaterThan(result.estimatedLandedCost.amountMinor);
    expect(result.finalCustomerPrice.amountMinor).toBeLessThanOrEqual(result.standardSellingPrice.amountMinor);
    expect(result.finalCustomerPrice.amountMinor).toBeGreaterThanOrEqual(result.estimatedLandedCost.amountMinor);
  });

  it("rejects a missing FX snapshot instead of guessing", () => {
    expect(() => calculatePrice(makeMoney(100, "CNY"), { ...assumptions, exchangeRates: [] })).toThrow("No trusted exchange-rate snapshot");
  });
});

describe("pricing environment configuration", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reads NGN kobo and BPS values without floating-point conversion", () => {
    vi.stubEnv("BUYLO_PRICING_CURRENCY", "NGN");
    vi.stubEnv("BUYLO_INTERNATIONAL_SHIPPING_MINOR", "125000");
    vi.stubEnv("BUYLO_CUSTOMS_BPS", "750");
    vi.stubEnv("BUYLO_LOCAL_DELIVERY_MINOR", "35000");
    vi.stubEnv("BUYLO_PAYMENT_PROCESSING_BPS", "165");
    vi.stubEnv("BUYLO_PAYMENT_PROCESSING_FIXED_MINOR", "10000");
    vi.stubEnv("BUYLO_OPERATING_COST_BPS", "500");
    vi.stubEnv("BUYLO_REQUIRED_PROFIT_MARGIN_BPS", "2000");
    vi.stubEnv("BUYLO_MINIMUM_PROFIT_MARGIN_BPS", "1000");
    vi.stubEnv("BUYLO_PROMOTION_DISCOUNT_BPS", "2000");
    vi.stubEnv("BUYLO_CNY_NGN_RATE_NUMERATOR", "300");
    vi.stubEnv("BUYLO_CNY_NGN_RATE_DENOMINATOR", "1");
    vi.stubEnv("BUYLO_CNY_NGN_RATE_SOURCE", "trusted-source-2026-12-06");

    const configured = pricingAssumptionsFromEnvironment();
    expect(configured.targetCurrency).toBe("NGN");
    expect(configured.internationalShipping.amountMinor).toBe(125000);
    expect(configured.customsBps).toBe(750);
    expect(configured.promotionDiscountBps).toBe(2000);
    expect(configured.exchangeRates[0]).toMatchObject({ rateNumerator: "300", rateDenominator: "1", source: "trusted-source-2026-12-06" });
  });

  it("rejects incomplete or malformed production configuration", () => {
    vi.stubEnv("BUYLO_PRICING_CURRENCY", "NGN");
    vi.stubEnv("BUYLO_INTERNATIONAL_SHIPPING_MINOR", "not-an-integer");
    expect(() => pricingAssumptionsFromEnvironment()).toThrow("BUYLO_INTERNATIONAL_SHIPPING_MINOR");
  });
});
