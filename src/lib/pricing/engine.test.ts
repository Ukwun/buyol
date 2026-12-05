import { describe, expect, it } from "vitest";
import { makeMoney } from "@/lib/money";
import type { Money } from "@/types/money";
import { calculatePrice, type PricingCostAssumptions } from "./engine";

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
