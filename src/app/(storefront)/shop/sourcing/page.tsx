import type { Metadata } from "next";
import { SupplierDiscovery } from "@/features/suppliers/components/SupplierDiscovery";

export const metadata: Metadata = { title: "Discover global suppliers | BUYLO" };

export default function SupplierDiscoveryPage() { return <SupplierDiscovery />; }
