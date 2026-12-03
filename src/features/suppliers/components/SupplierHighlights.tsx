"use client";
/* Supplier image hosts are provider-controlled and intentionally not allow-listed in next.config. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Globe2, ShoppingBag } from "lucide-react";
import { Alert } from "@/components/feedback";
import { Spinner } from "@/components/ui";
import type { SupplierProductResult } from "@/features/suppliers/adapters";
import styles from "./SupplierHighlights.module.css";

type Supplier = "alibaba" | "1688" | "temu";
type Highlight = SupplierProductResult & { supplier: Supplier };

const providers: Array<{ id: Supplier; label: string; query: string }> = [
  { id: "alibaba", label: "Alibaba", query: "popular products" },
  { id: "1688", label: "1688", query: "hot selling products" },
  { id: "temu", label: "Temu", query: "popular products" },
];

function displayMoney(value?: { amountMinor: number; currency: string }): string {
  return value ? `${value.currency} ${(value.amountMinor / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "Price on request";
}

export function SupplierHighlights() {
  const [products, setProducts] = useState<Highlight[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    void Promise.all(providers.map(async (provider) => {
      try {
        const response = await fetch(`/api/suppliers/search?supplier=${provider.id}&q=${encodeURIComponent(provider.query)}&limit=4`);
        if (!response.ok) return [];
        const body = await response.json() as { results?: SupplierProductResult[] };
        return (body.results ?? []).slice(0, 4).map((product) => ({ ...product, supplier: provider.id }));
      } catch { return []; }
    })).then((groups) => {
      if (cancelled) return;
      const next = groups.flat();
      setProducts(next);
      setState(next.length ? "ready" : "error");
    });
    return () => { cancelled = true; };
  }, []);

  if (state === "loading") return <div className={styles.loading}><Spinner size="medium" label="Loading supplier discoveries" /><span>Discovering products from global suppliers…</span></div>;
  if (state === "error") return <Alert variant="info" icon={<Globe2 size={18} />}>Supplier discoveries are available from the <Link href="/shop/sourcing">global sourcing area</Link>. Search is open; sign in only when you are ready to request or purchase a product.</Alert>;

  return <section className={styles.section} aria-labelledby="supplier-highlights-title"><div className={styles.heading}><div><p className={styles.eyebrow}>Live supplier discovery</p><h2 id="supplier-highlights-title">Explore products beyond BUYLO.</h2><p>These are live supplier results for sourcing research. BUYLO adds its 20% markup for review; procurement must confirm availability before purchase.</p></div><Link className={styles.link} href="/shop/sourcing">Search suppliers <ArrowRight size={16} aria-hidden="true" /></Link></div><div className={styles.grid}>{products.map((product) => <Link className={styles.card} href={`/shop/sourcing?supplier=${product.supplier}&q=${encodeURIComponent(product.title)}`} key={`${product.supplier}-${product.externalProductId}`}><div className={styles.image}>{product.images[0]?.url ? <img src={product.images[0].url} alt="" /> : <ShoppingBag size={28} aria-hidden="true" />}</div><div className={styles.body}><span>{providers.find((item) => item.id === product.supplier)?.label}</span><h3>{product.title}</h3><div className={styles.prices}><strong>{displayMoney(product.websitePrice ?? product.price)}</strong>{product.price ? <small>Supplier {displayMoney(product.price)}</small> : null}</div></div></Link>)}</div></section>;
}
