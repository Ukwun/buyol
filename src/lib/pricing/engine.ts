import type { ExchangeRateSnapshot, Money } from "@/types/money";
import { Timestamp } from "firebase-admin/firestore";
import { addMoney, compareMoney, makeMoney, multiplyMoneyByRatio, subtractMoney } from "@/lib/money";
import { convertMoney } from "@/lib/money/conversion";
import { assertCurrencyCode } from "@/lib/money/currency";

export interface PricingCostAssumptions {
  targetCurrency: string;
  internationalShipping: Money;
  customsBps: number;
  localDelivery: Money;
  paymentProcessingBps: number;
  paymentProcessingFixed: Money;
  operatingCostBps: number;
  requiredProfitMarginBps: number;
  minimumProfitMarginBps: number;
  promotionDiscountBps: number;
  exchangeRates: ExchangeRateSnapshot[];
}

export interface PricingResult {
  originalSupplierPrice: Money;
  convertedSupplierPrice: Money;
  estimatedLandedCost: Money;
  standardSellingPrice: Money;
  promotionalDiscount: Money;
  finalCustomerPrice: Money;
  appliedDiscountBps: number;
  exchangeRateSnapshot?: ExchangeRateSnapshot;
}

function nonNegativeBps(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 100_000) throw new Error(`${name} must be a safe basis-point value.`);
  return value;
}

function sum(values: Money[]): Money {
  if (!values.length) throw new Error("At least one monetary value is required.");
  return values.slice(1).reduce((total, value) => addMoney(total, value), values[0]);
}

function grossUp(prePayment: Money, feeBps: number, fixedFee: Money): Money {
  nonNegativeBps(feeBps, "Payment processing fee");
  if (feeBps >= 10_000) throw new Error("Payment processing fee must be below 100%.");
  const withFixed = addMoney(prePayment, fixedFee);
  return multiplyMoneyByRatio(withFixed, 10_000, 10_000 - feeBps, "up");
}

function rateFor(source: Money, targetCurrency: string, rates: ExchangeRateSnapshot[]): { money: Money; snapshot?: ExchangeRateSnapshot } {
  if (source.currency === targetCurrency) return { money: source };
  const rate = rates.find((candidate) => candidate.baseCurrency === source.currency && candidate.quoteCurrency === targetCurrency);
  if (!rate) throw new Error(`No trusted exchange-rate snapshot is configured for ${source.currency} to ${targetCurrency}.`);
  return { money: convertMoney(source, targetCurrency as Money["currency"], rate), snapshot: rate };
}

export function calculatePrice(sourcePrice: Money, assumptions: PricingCostAssumptions): PricingResult {
  assertCurrencyCode(assumptions.targetCurrency);
  const targetCurrency = assumptions.targetCurrency as Money["currency"];
  for (const cost of [assumptions.internationalShipping, assumptions.localDelivery, assumptions.paymentProcessingFixed]) {
    if (cost.currency !== targetCurrency || cost.amountMinor < 0) throw new Error("Pricing costs must be non-negative and use the target currency.");
  }
  const converted = rateFor(sourcePrice, assumptions.targetCurrency, assumptions.exchangeRates);
  const customs = multiplyMoneyByRatio(converted.money, nonNegativeBps(assumptions.customsBps, "Customs cost"), 10_000, "up");
  const landed = sum([converted.money, assumptions.internationalShipping, customs, assumptions.localDelivery]);
  const operating = multiplyMoneyByRatio(landed, nonNegativeBps(assumptions.operatingCostBps, "Operating cost"), 10_000, "up");
  const standardProfit = multiplyMoneyByRatio(landed, nonNegativeBps(assumptions.requiredProfitMarginBps, "Required profit margin"), 10_000, "up");
  const minimumProfit = multiplyMoneyByRatio(landed, nonNegativeBps(assumptions.minimumProfitMarginBps, "Minimum profit margin"), 10_000, "up");
  const standard = grossUp(sum([landed, operating, standardProfit]), assumptions.paymentProcessingBps, assumptions.paymentProcessingFixed);
  const floor = grossUp(sum([landed, operating, minimumProfit]), assumptions.paymentProcessingBps, assumptions.paymentProcessingFixed);
  const requestedDiscountBps = nonNegativeBps(assumptions.promotionDiscountBps, "Promotion discount");
  const requestedFinal = multiplyMoneyByRatio(standard, 10_000 - Math.min(requestedDiscountBps, 10_000), 10_000, "down");
  const finalPrice = compareMoney(requestedFinal, floor) < 0 ? floor : requestedFinal;
  return {
    originalSupplierPrice: sourcePrice,
    convertedSupplierPrice: converted.money,
    estimatedLandedCost: landed,
    standardSellingPrice: standard,
    promotionalDiscount: subtractMoney(standard, finalPrice),
    finalCustomerPrice: finalPrice,
    appliedDiscountBps: standard.amountMinor === 0 ? 0 : Math.round((standard.amountMinor - finalPrice.amountMinor) * 10_000 / standard.amountMinor),
    exchangeRateSnapshot: converted.snapshot,
  };
}

function envInteger(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed)) throw new Error(`${name} must be a safe integer.`);
  return parsed;
}

function envMoney(name: string, currency: Money["currency"]): Money {
  return makeMoney(envInteger(name, 0), currency);
}

export function pricingAssumptionsFromEnvironment(): PricingCostAssumptions {
  const targetCurrency = (process.env.BUYLO_PRICING_CURRENCY ?? "NGN").toUpperCase();
  assertCurrencyCode(targetCurrency);
  const target = targetCurrency as Money["currency"];
  const rates: ExchangeRateSnapshot[] = [];
  for (const base of ["CNY", "USD", "GBP", "EUR", "GHS", "ZAR", "AED", "AUD", "CAD", "CHF", "JPY", "KWD", "KRW"]) {
    if (base === target) continue;
    const numerator = process.env[`BUYLO_${base}_${target}_RATE_NUMERATOR`];
    const denominator = process.env[`BUYLO_${base}_${target}_RATE_DENOMINATOR`];
    if (numerator && denominator) rates.push({ baseCurrency: base as Money["currency"], quoteCurrency: target, rateNumerator: numerator, rateDenominator: denominator, capturedAt: Timestamp.now(), source: process.env[`BUYLO_${base}_${target}_RATE_SOURCE`] ?? "configured-trusted-source", roundingMode: "half-up" });
  }
  return {
    targetCurrency,
    internationalShipping: envMoney("BUYLO_INTERNATIONAL_SHIPPING_MINOR", target),
    customsBps: envInteger("BUYLO_CUSTOMS_BPS", 0),
    localDelivery: envMoney("BUYLO_LOCAL_DELIVERY_MINOR", target),
    paymentProcessingBps: envInteger("BUYLO_PAYMENT_PROCESSING_BPS", 0),
    paymentProcessingFixed: envMoney("BUYLO_PAYMENT_PROCESSING_FIXED_MINOR", target),
    operatingCostBps: envInteger("BUYLO_OPERATING_COST_BPS", 0),
    requiredProfitMarginBps: envInteger("BUYLO_REQUIRED_PROFIT_MARGIN_BPS", 2_000),
    minimumProfitMarginBps: envInteger("BUYLO_MINIMUM_PROFIT_MARGIN_BPS", 0),
    promotionDiscountBps: envInteger("BUYLO_PROMOTION_DISCOUNT_BPS", 2_000),
    exchangeRates: rates,
  };
}

export function calculateConfiguredPrice(sourcePrice: Money): PricingResult {
  return calculatePrice(sourcePrice, pricingAssumptionsFromEnvironment());
}
