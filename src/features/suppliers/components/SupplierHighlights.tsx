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

type Highlight = SupplierProductResult & { listingId?: string; listingSlug?: string };

// Rotate real 1688 discovery queries so the homepage does not become a
// static shelf of whichever single category was searched most recently.
const discoveryQueries = [
  "smart watch",
  "wireless headphones",
  "women handbag",
  "sneakers shoes",
  "home decor",
  "beauty accessories",
  "travel backpack",
  "kitchen organizer",
];

function shuffledQueries(): string[] {
  return [...discoveryQueries].sort(() => Math.random() - 0.5).slice(0, 4);
}

function displayMoney(value?: { amountMinor: number; currency: string }): string {
  return value ? `${value.currency} ${(value.amountMinor / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "Price on request";
}

export function SupplierHighlights() {
  const [products, setProducts] = useState<Highlight[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    void Promise.all(shuffledQueries().map(async (query) => {
      try {
        const response = await fetch(`/api/suppliers/search?supplier=1688&q=${encodeURIComponent(query)}&limit=4`);
        if (!response.ok) return [];
        const body = await response.json() as { results?: Array<SupplierProductResult & { listingId?: string; listingSlug?: string }> };
        return (body.results ?? []).slice(0, 4).map((product) => ({ ...product, images: product.images.map((image) => ({ ...image, url: productImageUrl(image.url) })) }));
      } catch { return []; }
    })).then((groups) => {
      if (cancelled) return;
      const next = [...new Map(groups.flat().filter((product) => product.listingId || product.externalProductId).map((product) => [product.listingId ?? product.externalProductId, product])).values()].sort(() => Math.random() - 0.5).slice(0, 12);
      setProducts(next);
      setState(next.length ? "ready" : "error");
    });
    return () => { cancelled = true; };
  }, []);

  if (state === "loading") return <div className={styles.loading}><Spinner size="medium" label="Loading featured products" /><span>Refreshing fresh BUYLO picks...</span></div>;
  if (state === "error") return <section className={styles.section} aria-labelledby="featured-products-title"><div className={styles.heading}><div><p className={styles.eyebrow}>Fresh picks</p><h2 id="featured-products-title">Find something made for you.</h2><p>New BUYLO products are being refreshed. Check again shortly.</p></div></div><Alert variant="info" icon={<Globe2 size={18} />}>We are refreshing the marketplace selection.</Alert><div className={styles.grid}>{["New arrivals", "Everyday essentials", "Global favourites", "More to discover"].map((label) => <div className={styles.card} aria-hidden="true" key={label}><div className={`${styles.image} ${styles.placeholderImage}`}><ShoppingBag size={30} /></div><div className={styles.body}><span>BUYLO selection</span><h3>{label}</h3><div className={styles.prices}><strong>Refreshing</strong></div></div></div>)}</div></section>;

  return <section className={styles.section} aria-labelledby="supplier-highlights-title"><div className={styles.heading}><div><p className={styles.eyebrow}>Fresh picks</p><h2 id="supplier-highlights-title">Find something made for you.</h2><p>Discover a changing selection of BUYLO products across fashion, electronics, home, beauty and more.</p></div><Link className={styles.link} href="/shop">View all products <ArrowRight size={16} aria-hidden="true" /></Link></div><div className={styles.grid}>{products.map((product) => <Link className={styles.card} href={product.listingSlug ? `/products/${product.listingSlug}` : "/shop"} key={product.listingId ?? product.externalProductId}><div className={styles.image}>{product.images[0]?.url ? <img src={product.images[0].url} alt={product.title} /> : <ShoppingBag size={28} aria-hidden="true" />}</div><div className={styles.body}><span>BUYLO selection</span><h3>{product.title}</h3><div className={styles.prices}><strong>{displayMoney(product.websitePrice ?? product.price)}</strong></div></div></Link>)}</div></section>;
}
