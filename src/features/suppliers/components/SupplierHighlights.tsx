"use client";
/* Supplier image hosts are provider-controlled and intentionally not allow-listed in next.config. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Globe2, ShoppingBag } from "lucide-react";
import { Alert } from "@/components/feedback";
import { Spinner } from "@/components/ui";
import type { SupplierProductResult } from "@/features/suppliers/adapters";
import { productImageUrl } from "@/features/catalog/image-url";
import styles from "./SupplierHighlights.module.css";

type Supplier = "alibaba" | "1688" | "temu";
type Highlight = SupplierProductResult & { supplier: Supplier; listingId?: string; listingSlug?: string };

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
        return (body.results ?? []).slice(0, 4).map((product) => ({ ...product, images: product.images.map((image) => ({ ...image, url: productImageUrl(image.url) })), supplier: provider.id }));
      } catch { return []; }
    })).then((groups) => {
      if (cancelled) return;
      const next = groups.flat();
      setProducts(next);
      setState(next.length ? "ready" : "error");
    });
    return () => { cancelled = true; };
  }, []);

  if (state === "loading") return <div className={styles.loading}><Spinner size="medium" label="Loading featured products" /><span>Preparing a fresh BUYLO selection…</span></div>;
  if (state === "error") return <section className={styles.section} aria-labelledby="featured-products-title"><div className={styles.heading}><div><p className={styles.eyebrow}>Featured selection</p><h2 id="featured-products-title">Find something made for you.</h2><p>Our newest marketplace selection is being refreshed. These previews will become live product cards as the catalogue connects.</p></div></div><Alert variant="info" icon={<Globe2 size={18} />}>Live product availability is being refreshed. Preview cards are not purchasable yet.</Alert><div className={styles.grid}>{["New arrivals", "Everyday essentials", "Global favourites", "More to discover"].map((label) => <div className={styles.card} aria-hidden="true" key={label}><div className={`${styles.image} ${styles.placeholderImage}`}><ShoppingBag size={30} /></div><div className={styles.body}><span>BUYLO selection</span><h3>{label}</h3><div className={styles.prices}><strong>Coming soon</strong></div></div></div>)}</div></section>;

  return <section className={styles.section} aria-labelledby="supplier-highlights-title"><div className={styles.heading}><div><p className={styles.eyebrow}>Featured selection</p><h2 id="supplier-highlights-title">Find something made for you.</h2><p>Shop BUYLO products from our global marketplace selection. Prices shown include BUYLO&apos;s marketplace markup.</p></div><Link className={styles.link} href="/shop">View all products <ArrowRight size={16} aria-hidden="true" /></Link></div><div className={styles.grid}>{products.map((product) => <Link className={styles.card} href={product.listingSlug ? `/products/${product.listingSlug}` : "/shop"} key={`${product.supplier}-${product.externalProductId}`}><div className={styles.image}>{product.images[0]?.url ? <img src={product.images[0].url} alt="" /> : <ShoppingBag size={28} aria-hidden="true" />}</div><div className={styles.body}><span>BUYLO selection</span><h3>{product.title}</h3><div className={styles.prices}><strong>{displayMoney(product.websitePrice ?? product.price)}</strong></div></div></Link>)}</div></section>;
}
