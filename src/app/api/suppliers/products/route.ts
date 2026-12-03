import { NextResponse } from "next/server";
import { z } from "zod";
import { assertRateLimit } from "@/lib/security/rate-limit";
import { assertSupplierCapability, resolveSupplierAdapter } from "@/features/suppliers/adapters";
import { getAuthenticatedServerUser } from "@/lib/auth/session";
import { hasAnyActiveVendorMembership, isPlatformAdmin } from "@/lib/permissions";

const inputSchema = z.object({ supplier: z.enum(["alibaba", "1688", "temu"]), id: z.string().trim().min(1).max(500) });

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedServerUser();
    if (!user || (!(await hasAnyActiveVendorMembership(user.uid)) && !(await isPlatformAdmin(user.uid)))) return NextResponse.json({ error: "Supplier research access is restricted." }, { status: 403 });
    const input = inputSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    const address = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? request.headers.get("x-nf-client-connection-ip") ?? "unknown";
    assertRateLimit(`supplier-detail:${address}`, 60, 60_000);
    const adapter = resolveSupplierAdapter(input.supplier);
    if (!adapter) return NextResponse.json({ error: "Supplier is not supported." }, { status: 404 });
    assertSupplierCapability(adapter, "productDetails");
    const product = await adapter.getProduct?.({ supplierId: input.supplier }, input.id);
    if (!product) return NextResponse.json({ error: "Supplier details are unavailable." }, { status: 502 });
    return NextResponse.json({ supplier: input.supplier, product });
  } catch (error) {
    const status = error instanceof z.ZodError ? 400 : error instanceof Error && error.message.startsWith("Too many") ? 429 : 502;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Supplier details failed." }, { status });
  }
}
