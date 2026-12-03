import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedServerUser } from "@/lib/auth/session";
import { assertRateLimit } from "@/lib/security/rate-limit";
import { assertSupplierCapability, resolveSupplierAdapter } from "@/features/suppliers/adapters";

const querySchema = z.object({ supplier: z.enum(["alibaba", "1688", "temu"]), q: z.string().trim().min(2).max(120), page: z.coerce.number().int().min(1).max(25).default(1), limit: z.coerce.number().int().min(1).max(40).default(20) });

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedServerUser();
    if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const input = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    assertRateLimit(`supplier-search:${user.uid}`, 20, 60_000);
    const adapter = resolveSupplierAdapter(input.supplier);
    if (!adapter) return NextResponse.json({ error: "Supplier is not supported." }, { status: 404 });
    assertSupplierCapability(adapter, "productSearch");
    if (!adapter.searchProducts) return NextResponse.json({ error: "Supplier search is unavailable." }, { status: 501 });
    const results = await adapter.searchProducts({ supplierId: input.supplier }, input.q, input);
    const start = (input.page - 1) * input.limit;
    const pagedResults = input.supplier === "temu" ? results.slice(start, start + input.limit) : results.slice(0, input.limit);
    return NextResponse.json({ supplier: input.supplier, query: input.q, page: input.page, limit: input.limit, results: pagedResults, hasMore: input.supplier === "temu" ? results.length > start + input.limit : results.length >= input.limit });
  } catch (error) {
    const status = error instanceof z.ZodError ? 400 : error instanceof Error && error.message.startsWith("Too many") ? 429 : 502;
    return NextResponse.json({ error: error instanceof Error ? error.message : "Supplier search failed." }, { status });
  }
}
