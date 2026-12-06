import Image from "next/image";
import Link from "next/link";
import { requireCustomerSession } from "@/lib/auth/session";
import { getCart } from "@/features/cart/server";
import styles from "./page.module.css";

export default async function CartPage() {
  const user = await requireCustomerSession("/cart");
  const customerId: string = user.uid;
  const cart = await getCart(customerId);
  const grouped = cart.items.reduce<Record<string, typeof cart.items>>((groups, item) => { (groups[item.vendorId] ??= []).push(item); return groups; }, {});
  return <div className={styles.page}><h1>Your cart</h1>{!cart.items.length ? <p>Your cart is empty. <Link href="/shop">Continue shopping.</Link></p> : <>{cart.currencies.length > 1 ? <p className={styles.notice}>Your cart contains multiple currencies. Totals are shown per currency and will require an explicit conversion policy at checkout.</p> : null}{Object.entries(grouped).map(([vendorId, items]) => <section className={styles.group} key={vendorId}><h2>BUYLO store</h2>{items.map((item) => <article className={styles.item} key={item.id}>{item.image?.url ? <Image src={item.image.url} alt={item.image.alt ?? item.title} width={96} height={96} unoptimized /> : null}<div><strong>{item.title}</strong><p>{item.variantTitle ?? item.sku}</p><span>{item.availability === "available" ? "Available" : "Unavailable"}</span></div><span>{item.unitPrice ? `${item.unitPrice.currency} ${(item.unitPrice.amountMinor / 100).toFixed(2)}` : "Unavailable"}</span><span>Qty {item.quantity}</span></article>)}</section>)}<Link href="/checkout">Proceed to checkout</Link></>}</div>;
}
