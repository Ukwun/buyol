"use client";

import { useState } from "react";
import { ShoppingCart, Zap } from "lucide-react";
import { Button } from "@/components/ui";
import type { ProductVariantSummary } from "@/types/firestore";
import styles from "./ProductActions.module.css";

export function ProductActions({ listingId, variants, basePrice }: { listingId: string; variants: ProductVariantSummary[]; basePrice?: { amountMinor: number; currency: string } }) {
  const [variantId, setVariantId] = useState(variants[0]?.id ?? "");
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState<"cart" | "buy" | null>(null);
  const [message, setMessage] = useState("");
  const selected = variants.find((variant) => variant.id === variantId);
  const price = selected?.price ?? basePrice;
  async function add(destination: "cart" | "buy") {
    setBusy(destination); setMessage("");
    try {
      const response = await fetch("/api/cart", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ item: { listingId, variantId: variantId || undefined, quantity } }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Please sign in to add this product.");
      window.location.href = destination === "buy" ? "/checkout" : "/cart";
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to add this product."); } finally { setBusy(null); }
  }
  return <div className={styles.actions}>{price ? <strong className={styles.price}>{price.currency} {(price.amountMinor / (price.currency === "JPY" || price.currency === "KRW" ? 1 : 100)).toLocaleString(undefined, { minimumFractionDigits: price.currency === "JPY" || price.currency === "KRW" ? 0 : 2, maximumFractionDigits: price.currency === "JPY" || price.currency === "KRW" ? 0 : 2 })}</strong> : null}{variants.length ? <label className={styles.field}>Size, colour or option<select value={variantId} onChange={(event) => setVariantId(event.target.value)}>{variants.map((variant) => <option value={variant.id} key={variant.id} disabled={variant.available === false}>{variant.title}{variant.available === false ? " · Unavailable" : ` · ${variant.price.currency} ${(variant.price.amountMinor / 100).toFixed(2)}`}</option>)}</select></label> : null}<label className={styles.field}>Quantity<input type="number" min="1" max="1000" value={quantity} onChange={(event) => setQuantity(Math.max(1, Math.min(1000, Number(event.target.value) || 1)))} /></label><div className={styles.buttons}><Button type="button" loading={busy === "cart"} disabled={busy !== null || selected?.available === false} startIcon={<ShoppingCart size={17} />} onClick={() => void add("cart")}>Add to cart</Button><Button type="button" variant="secondary" loading={busy === "buy"} disabled={busy !== null || selected?.available === false} startIcon={<Zap size={17} />} onClick={() => void add("buy")}>Buy now</Button></div>{message ? <p className={styles.message} role="alert">{message}</p> : null}</div>;
}
