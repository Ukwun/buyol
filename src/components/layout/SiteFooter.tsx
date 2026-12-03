import { siteConfig } from "@/config/site";
import Link from "next/link";
import { ArrowUpRight, Globe2, Heart, Mail } from "lucide-react";
import styles from "./SiteFooter.module.css";

export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={styles.inner}>
        <div className={styles.brand}><strong>{siteConfig.name}</strong><p>{siteConfig.metadata.description}</p><div className={styles.socials}><a href="#footer" aria-label="BUYLO email"><Mail size={17} /></a><a href="#footer" aria-label="BUYLO global marketplace"><Globe2 size={17} /></a><a href="#footer" aria-label="BUYLO community"><Heart size={17} /></a></div></div>
        <nav className={styles.columns} aria-label="Footer navigation"><div><strong>Shop</strong><Link href="/shop">All products <ArrowUpRight size={14} /></Link><Link href="/shop#catalog">Featured selection <ArrowUpRight size={14} /></Link></div><div><strong>Account</strong><Link href="/account">My account <ArrowUpRight size={14} /></Link><Link href="/cart">Cart <ArrowUpRight size={14} /></Link></div><div><strong>Sell with BUYLO</strong><Link href="/vendor">Vendor centre <ArrowUpRight size={14} /></Link><Link href="/sign-up">Create account <ArrowUpRight size={14} /></Link></div></nav>
      </div>
      <div className={styles.bottom}><span>© {new Date().getFullYear()} {siteConfig.name}. All rights reserved.</span><span>Shop · Trade · Grow</span></div>
    </footer>
  );
}
