"use client";
/* Supplier image hosts are provider-controlled and intentionally not allow-listed in next.config. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, ExternalLink, Search, ShoppingBag } from "lucide-react";
import { Alert } from "@/components/feedback";
import { Badge, Button, Card, CardBody, CardHeader, Spinner } from "@/components/ui";
import { FormField, Input, Select } from "@/components/forms";
import { multiplyMoneyByRatio } from "@/lib/money";
import type { SupplierProductResult } from "@/features/suppliers/adapters";
import styles from "./SupplierDiscovery.module.css";

type Supplier = "alibaba" | "1688" | "temu";

function money(value?: { amountMinor: number; currency: string }): string {
  return value ? `${value.currency} ${(value.amountMinor / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "Price unavailable";
}

export function SupplierDiscovery() {
  const [supplier, setSupplier] = useState<Supplier>("alibaba");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SupplierProductResult[]>([]);
  const [selected, setSelected] = useState<SupplierProductResult>();
  const [variantId, setVariantId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);

  async function search(event: React.FormEvent) {
    event.preventDefault();
    if (query.trim().length < 2) return;
    setBusy(true); setMessage(undefined); setSelected(undefined);
    try {
      const response = await fetch(`/api/suppliers/search?supplier=${supplier}&q=${encodeURIComponent(query.trim())}`);
      const body = await response.json() as { results?: SupplierProductResult[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? "Supplier search is unavailable.");
      setResults(body.results ?? []);
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Supplier search failed." }); }
    finally { setBusy(false); }
  }

  async function openDetails(product: SupplierProductResult) {
    setBusy(true); setMessage(undefined);
    try {
      const reference = supplier === "1688" ? product.supplierProductId : product.supplierUrl ?? product.supplierProductId;
      const response = await fetch(`/api/suppliers/products?supplier=${supplier}&id=${encodeURIComponent(reference)}`);
      const body = await response.json() as { product?: SupplierProductResult; error?: string };
      if (!response.ok || !body.product) throw new Error(body.error ?? "Product details are unavailable.");
      setSelected(body.product); setVariantId(body.product.variants[0]?.id ?? "");
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Product details failed." }); }
    finally { setBusy(false); }
  }

  async function requestSourcing() {
    if (!selected) return;
    setBusy(true); setMessage(undefined);
    const variant = selected.variants.find((item) => item.id === variantId);
    try {
      const response = await fetch("/api/sourcing-requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ supplier, externalProductId: selected.supplierProductId, supplierUrl: selected.supplierUrl, selectedVariantId: variant?.id, quantity: Number(quantity) }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Unable to submit sourcing request.");
      setMessage({ ok: true, text: "Sourcing request submitted. BUYLO procurement will review it before any purchase or payment request." });
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Unable to submit sourcing request." }); }
    finally { setBusy(false); }
  }

  const selectedVariant = selected?.variants.find((item) => item.id === variantId);
  const selectedSupplierPrice = selectedVariant?.price ?? selected?.sourcePrice ?? undefined;
  const selectedWebsitePrice = selectedSupplierPrice ? multiplyMoneyByRatio(selectedSupplierPrice, 12, 10, "half-up") : selected?.websitePrice;

  return <div className={styles.wrapper}>
    <div className={styles.heading}><div><p className={styles.eyebrow}>Global sourcing</p><h1>Discover beyond BUYLO.</h1><p>Search supplier catalogues, compare live source data and ask our procurement team to source a product for you.</p></div><Badge variant="info">Manual procurement</Badge></div>
    {message ? <Alert variant={message.ok ? "success" : "error"}>{message.text}</Alert> : null}
    <form className={styles.searchForm} onSubmit={search}><FormField controlId="supplier" label="Supplier"><Select id="supplier" value={supplier} onChange={(event) => setSupplier(event.target.value as Supplier)}><option value="alibaba">Alibaba</option><option value="1688">1688</option><option value="temu">Temu</option></Select></FormField><FormField controlId="supplierQuery" label="Search products"><Input id="supplierQuery" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. wireless headphones" minLength={2} required /></FormField><Button type="submit" loading={busy}><Search size={17} aria-hidden="true" /> Search</Button></form>
    {busy && !selected ? <div className={styles.loading}><Spinner size="medium" label="Searching supplier catalogue" /></div> : null}
    {!busy && !results.length ? <Card><CardBody><div className={styles.empty}><ShoppingBag size={28} aria-hidden="true" /><h2>Search a supplier catalogue</h2><p>Results are fetched securely from the selected provider. No supplier purchase is made from this page.</p></div></CardBody></Card> : null}
    <div className={styles.layout}>
      <div className={styles.results} aria-live="polite">{results.map((product) => <button className={styles.result} type="button" key={`${supplier}-${product.supplierProductId}`} onClick={() => void openDetails(product)}><div className={styles.resultImage}>{product.images[0]?.url ? <img src={product.images[0].url} alt="" /> : <ShoppingBag size={26} aria-hidden="true" />}</div><div><h2>{product.title}</h2><p>{product.availability === "available" ? "Available from supplier" : "Availability requires confirmation"}</p><strong>{money(product.websitePrice ?? product.sourcePrice ?? undefined)}</strong></div><ArrowRight size={18} aria-hidden="true" /></button>)}</div>
      {selected ? <Card interactive><CardHeader><div className={styles.detailHeading}><div><p className={styles.eyebrow}>{supplier}</p><h2>{selected.title}</h2></div>{selected.supplierUrl ? <a href={selected.supplierUrl} target="_blank" rel="noreferrer" aria-label="Open original supplier product"><ExternalLink size={18} /></a> : null}</div></CardHeader><CardBody><div className={styles.detailImage}>{selected.images[0]?.url ? <img src={selected.images[0].url} alt={selected.title} /> : <ShoppingBag size={42} aria-hidden="true" />}</div><dl className={styles.prices}><div><dt>Supplier price</dt><dd>{money(selectedSupplierPrice)}</dd></div><div><dt>BUYLO price (+20%)</dt><dd>{money(selectedWebsitePrice)}</dd></div></dl>{selected.variants.length ? <FormField controlId="supplierVariant" label="Variant"><Select id="supplierVariant" value={variantId} onChange={(event) => setVariantId(event.target.value)}>{selected.variants.map((variant) => <option value={variant.id} key={variant.id}>{variant.name} · {money(variant.price)}</option>)}</Select></FormField> : null}<FormField controlId="sourcingQuantity" label="Quantity"><Input id="sourcingQuantity" type="number" min="1" max="1000" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></FormField><Button type="button" loading={busy} onClick={() => void requestSourcing()}>Request this product <ArrowRight size={17} aria-hidden="true" /></Button><p className={styles.note}>This creates a sourcing request for procurement review. It does not charge you, reserve stock or place a supplier order.</p></CardBody></Card> : null}
    </div>
    <p className={styles.authNote}>Browsing is open to everyone. To request procurement, purchase products, sell on BUYLO or message a seller, <Link href="/sign-in?redirect=%2Fshop%2Fsourcing">sign in</Link> or <Link href="/sign-up">create an account</Link>.</p>
  </div>;
}
