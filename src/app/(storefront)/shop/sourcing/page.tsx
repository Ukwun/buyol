import type { Metadata } from "next";
import { SupplierDiscovery } from "@/features/suppliers/components/SupplierDiscovery";
import { requireVendorSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Discover global suppliers | BUYLO" };

export default async function SupplierDiscoveryPage() { await requireVendorSession(); return <SupplierDiscovery />; }
