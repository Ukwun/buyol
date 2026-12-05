import type { Metadata } from "next";
import { connection } from "next/server";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui";
import { publicProductImages } from "@/features/catalog/media";
import { ProductActions } from "@/features/cart/components/ProductActions";
import { getPublishedProductBySlug, listPublishedProducts } from "@/features/catalog/server";
import { getSupplierProductForListing, refreshPlatformSupplierListing } from "@/features/suppliers/listings";
import { getPublishedProductReviews } from "@/features/reviews/storefront";
import { ConversationPanel } from "@/features/messaging/components";
import styles from "./page.module.css";

export const metadata: Metadata = { title: "Product | BUYLO" };

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const initialProduct = await getPublishedProductBySlug((await params).slug);
  if (!initialProduct) notFound();
  const product = await refreshPlatformSupplierListing(initialProduct).catch(() => initialProduct);
  const supplierProduct = await getSupplierProductForListing(product);
  const images = await publicProductImages(product);
  const [reviews, related] = await Promise.all([getPublishedProductReviews(product.id), listPublishedProducts()]);
  const similar = related.filter((item) => item.id !== product.id && (product.categoryIds.length === 0 || item.categoryIds.some((categoryId) => product.categoryIds.includes(categoryId)))).slice(0, 4);
  const supplier = product.supplierSource?.supplierId;
  const availability = supplierProduct?.availability;

  return <article className={styles.page}>
    <div className={styles.gallery}>{images.length ? images.map((image, index) => image.url ? <Image key={image.storagePath ?? image.url} src={image.url} alt={image.alt ?? product.title} width={800} height={800} unoptimized preload={index === 0} /> : null) : <div className={styles.placeholder}>No image</div>}</div>
    <div className={styles.details}>
      <Badge variant={availability === "unavailable" ? "danger" : "success"}>{availability === "unavailable" ? "Unavailable" : availability === "unknown" ? "Availability being verified" : "Available on BUYLO"}</Badge>
      <p className={styles.brand}>{supplier === "alibaba" ? "Alibaba" : supplier === "1688" ? "1688" : product.brand ?? "BUYLO store"}</p>
      <h1>{product.title}</h1>
      <div className={styles.rating} aria-label={`${product.ratingAverage ?? 0} out of 5 stars`}>★★★★★ <span>{product.ratingAverage ? product.ratingAverage.toFixed(1) : "New"} · {product.reviewCount ?? reviews.length} reviews</span></div>
      <p className={styles.description}>{product.description || "Product details are being verified."}</p>
      <ProductActions listingId={product.id} variants={product.variantSummaries} basePrice={product.sellingPrice} />
      <ConversationPanel listingId={product.id} />
    </div>
    <section className={styles.reviews} aria-labelledby="reviews-title"><div className={styles.sectionHeading}><h2 id="reviews-title">Customer reviews</h2><span>{reviews.length} published</span></div>{reviews.length ? reviews.map((review) => <article className={styles.review} key={review.id}><strong>{"★".repeat(Math.max(0, Math.min(5, review.rating)))}</strong><h3>{review.title}</h3><p>{review.body}</p>{review.verifiedPurchase ? <small>Verified purchase</small> : null}</article>) : <p className={styles.muted}>Reviews will appear here after verified customers share their experience.</p>}</section>
    {similar.length ? <section className={styles.similar} aria-labelledby="similar-title"><h2 id="similar-title">You may also like</h2><div className={styles.similarGrid}>{similar.map((item) => <a href={`/products/${item.slug}`} key={item.id}><strong>{item.title}</strong><span>{(item.sellingPrice ?? item.variantSummaries[0]?.price)?.currency}</span></a>)}</div></section> : null}
  </article>;
}
