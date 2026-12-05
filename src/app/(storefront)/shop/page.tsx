import type { Metadata } from "next";
import { connection } from "next/server";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, MessageCircle, PackageCheck, PackageOpen, ShieldCheck, Truck } from "lucide-react";
import { Alert, EmptyState } from "@/components/feedback";
import { getActiveCategories, listPublicMarketplaceProducts } from "@/features/catalog/storefront";
import { publicProductImages } from "@/features/catalog/media";
import { HomeHero } from "@/features/storefront/components";
import { SupplierHighlights } from "@/features/suppliers/components/SupplierHighlights";
import { PLATFORM_SOURCING_VENDOR_ID } from "@/features/suppliers/listings";
import { marketplaceCategories } from "@/features/catalog/marketplace-categories";
import type { ProductImage, VendorListingDocument } from "@/types/firestore";
import styles from "../page.module.css";

export const metadata: Metadata = { title: "BUYLO | Global marketplace" };

function ProductCard({ product, images }: { product: VendorListingDocument; images: ProductImage[] }) {
  const price = product.sellingPrice ?? product.variantSummaries[0]?.price;
  const supplier = product.supplierSource?.supplierId;
  return <Link className={styles.product} href={`/products/${product.slug}`}><div className={styles.image}>{images[0]?.url ? <Image src={images[0].url} alt={images[0].alt ?? product.title} width={640} height={480} sizes="(max-width: 36rem) 100vw, (max-width: 64rem) 50vw, 25vw" unoptimized /> : <div className={styles.imagePlaceholder}><PackageOpen size={34} aria-hidden="true" /><span>Product image coming soon</span></div>}</div><div className={styles.productBody}><span className={styles.productTag}>{supplier === "alibaba" ? "Alibaba" : supplier === "1688" ? "1688" : product.brand ?? "BUYLO store"}</span><h3>{product.title}</h3><p>{product.shortDescription ?? product.description}</p><strong>{price?.currency ?? ""} {price ? (price.amountMinor / (price.currency === "JPY" || price.currency === "KRW" ? 1 : 100)).toLocaleString(undefined, { minimumFractionDigits: price.currency === "JPY" || price.currency === "KRW" ? 0 : 2, maximumFractionDigits: price.currency === "JPY" || price.currency === "KRW" ? 0 : 2 }) : ""}</strong>{product.supplierVerificationStatus === "verified" ? <small className={styles.verification}>Verified listing</small> : null}</div></Link>;
}

export default async function ShopPage({ searchParams }: { searchParams: Promise<{ q?: string; category?: string; supplier?: "alibaba" | "1688"; sort?: "newest" | "price-low" | "price-high"; page?: string }> }) {
  const params = await searchParams;
  await connection();
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  let publicProducts: VendorListingDocument[] = [];
  let categories: Awaited<ReturnType<typeof getActiveCategories>> = [];
  let catalogAvailable = true;
  try {
    [publicProducts, categories] = await Promise.all([listPublicMarketplaceProducts(params.q, params.category, params.supplier, params.sort ?? "newest", page), getActiveCategories()]);
  } catch (error) {
    catalogAvailable = false;
    console.error("Unable to load the public catalogue.", error);
  }
  const featuredProducts = publicProducts.filter((product) => product.vendorId === PLATFORM_SOURCING_VENDOR_ID);
  const productsWithImages = await Promise.all(publicProducts.map(async (product) => ({ product, images: await publicProductImages(product) })));
  const categoryEntries = [...marketplaceCategories.map((category) => ({ id: category.id, name: category.name, count: publicProducts.filter((product) => product.categoryIds.includes(category.id)).length })), ...categories.map((category) => ({ id: category.id, name: category.name, count: publicProducts.filter((product) => product.categoryIds.includes(category.id)).length }))].filter((category, index, all) => category.count > 0 && all.findIndex((item) => item.id === category.id) === index);
  const nextParams = new URLSearchParams(); if (params.q) nextParams.set("q", params.q); if (params.category) nextParams.set("category", params.category); if (params.supplier) nextParams.set("supplier", params.supplier); if (params.sort) nextParams.set("sort", params.sort); nextParams.set("page", String(page + 1));

  return <div className={styles.page}>
    <HomeHero />
    {!catalogAvailable ? <Alert variant="warning" title="Marketplace catalogue temporarily unavailable">BUYLO is online, but its secure catalogue connection is not ready. Please try again shortly.</Alert> : null}
    <section className={styles.promiseRow} aria-label="BUYLO customer promises">
      <div><Truck size={22} aria-hidden="true" /><span><strong>Shipping by store</strong><small>Shipping methods are set by each vendor</small></span></div>
      <div><ShieldCheck size={22} aria-hidden="true" /><span><strong>Provider-verified payments</strong><small>Orders update after provider verification</small></span></div>
      <div><PackageCheck size={22} aria-hidden="true" /><span><strong>Order updates</strong><small>View your order status in your account</small></span></div>
      <div><MessageCircle size={22} aria-hidden="true" /><span><strong>Message vendors</strong><small>Ask a seller directly about a listing</small></span></div>
    </section>
    <SupplierHighlights products={featuredProducts} />
    <section className={styles.section} aria-labelledby="categories-title">
      <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>Browse the marketplace</p><h2 id="categories-title">Find your next favourite.</h2></div>{categories.length ? <Link href="#catalog" className={styles.textLink}>View all <ArrowRight size={16} aria-hidden="true" /></Link> : null}</div>
      <div className={styles.marketplaceLayout}>
        <aside className={styles.categoryPanel} aria-label="Shop by category"><strong>Shop by category</strong><Link className={!params.category ? styles.activeCategory : ""} href="/shop">All products <span>{publicProducts.length}</span></Link>{categoryEntries.map((category) => <Link className={params.category === category.id ? styles.activeCategory : ""} href={`/shop?category=${encodeURIComponent(category.id)}`} key={category.id}>{category.name} <span>{category.count}</span></Link>)}</aside>
        <div>{productsWithImages.length ? <div className={styles.grid}>{productsWithImages.slice(0, 8).map(({ product, images }) => <ProductCard product={product} images={images} key={product.id} />)}</div> : <EmptyState title="Products are loading into BUYLO" description="Published products will appear here as the marketplace catalogue is refreshed." />}</div>
      </div>
    </section>
    <section className={styles.section} id="catalog" aria-labelledby="catalog-title">
      <div className={styles.sectionHeading}><div><p className={styles.eyebrow}>BUYLO marketplace</p><h2 id="catalog-title">Made to be discovered.</h2></div><Link href="#catalog" className={styles.textLink}>Browse all <ArrowRight size={16} aria-hidden="true" /></Link></div>
      <form className={styles.filters} method="get"><label className={styles.search}>Search<input name="q" defaultValue={params.q} placeholder="Search products, brands and stores" /></label><label>Supplier<select name="supplier" defaultValue={params.supplier ?? ""}><option value="">All suppliers</option><option value="alibaba">Alibaba</option><option value="1688">1688</option></select></label><label>Category<select name="category" defaultValue={params.category ?? ""}><option value="">All categories</option>{categoryEntries.map((category) => <option value={category.id} key={category.id}>{category.name} ({category.count})</option>)}</select></label><label>Sort<select name="sort" defaultValue={params.sort ?? "newest"}><option value="newest">Newest</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option></select></label><button type="submit">Search</button></form>
      {productsWithImages.length === 0 ? <div className={styles.empty}><EmptyState title="Products are loading into BUYLO" description="Featured products will appear here as the marketplace catalogue is refreshed." /></div> : <><div className={styles.grid}>{productsWithImages.map(({ product, images }) => <ProductCard product={product} images={images} key={product.id} />)}</div>{productsWithImages.length === 24 ? <div><Link href={`/shop?${nextParams.toString()}`} className={styles.textLink}>Load more products <ArrowRight size={16} aria-hidden="true" /></Link></div> : null}</>}
    </section>
  </div>;
}
