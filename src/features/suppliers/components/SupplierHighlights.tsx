import Link from "next/link";
import Image from "next/image";
import { ArrowRight, ShoppingBag } from "lucide-react";
import { productImageUrl } from "@/features/catalog/image-url";
import type { VendorListingDocument } from "@/types/firestore";
import styles from "./SupplierHighlights.module.css";

function displayMoney(value?: { amountMinor: number; currency: string }): string {
  return value ? `${value.currency} ${(value.amountMinor / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "Price on request";
}

function imageUrl(product: VendorListingDocument): string | undefined {
  const source = product.images.find((image) => image.isPrimary)?.url ?? product.images[0]?.url;
  return productImageUrl(source);
}

export async function SupplierHighlights({ products }: { products: VendorListingDocument[] }) {
  return <section className={styles.section} aria-labelledby="supplier-highlights-title">
    <div className={styles.heading}>
      <div><p className={styles.eyebrow}>Fresh picks</p><h2 id="supplier-highlights-title">Find something made for you.</h2><p>Discover a changing selection of BUYLO products across fashion, electronics, home, beauty and more.</p></div>
      <Link className={styles.link} href="/shop">View all products <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
    {products.length ? <div className={styles.grid}>{products.map((product) => {
      const price = product.sellingPrice ?? product.variantSummaries[0]?.price;
      const url = imageUrl(product);
      return <Link className={styles.card} href={`/products/${product.slug}`} key={product.id}>
        <div className={styles.image}>{url ? <Image src={url} alt={product.title} width={640} height={480} sizes="(max-width: 36rem) 50vw, 240px" unoptimized /> : <ShoppingBag size={28} aria-hidden="true" />}</div>
        <div className={styles.body}><span>{product.supplierSource?.supplierId === "alibaba" ? "Alibaba" : product.supplierSource?.supplierId === "1688" ? "1688" : "BUYLO selection"}</span><h3>{product.title}</h3><div className={styles.prices}><strong>{displayMoney(price)}</strong></div>{product.supplierVerificationStatus === "verified" ? <small>Verified listing</small> : null}</div>
      </Link>;
    })}</div> : <div className={styles.empty}>Fresh product selections are temporarily unavailable. Please try again shortly.</div>}
  </section>;
}
