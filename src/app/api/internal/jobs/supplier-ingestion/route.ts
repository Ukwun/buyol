import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import { ingestSupplierCatalogueBatch } from "@/features/suppliers/listings";

const queries = ["wireless headphones", "smart watch", "sneakers", "handbag", "home storage", "phone accessories"] as const;

function authorized(request: Request): boolean {
  const expected = process.env.BUYLO_SCHEDULED_JOBS_TOKEN;
  const provided = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!expected || !provided) return false;
  const a = Buffer.from(expected); const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Scheduled job authentication failed." }, { status: 401 });
  if (process.env.BUYLO_SUPPLIER_INGESTION_ENABLED !== "true") {
    return NextResponse.json({ enabled: false, skipped: true, reason: "Supplier ingestion is disabled until explicitly enabled." });
  }
  const db = getFirebaseAdminFirestore();
  const stateRef = db.collection("supplierIngestionState").doc("public-catalogue");
  const stateSnapshot = await stateRef.get();
  const state = stateSnapshot.exists ? stateSnapshot.data() ?? {} : {};
  const provider = state.provider === "alibaba" ? "alibaba" : "1688";
  const queryIndex = Number.isInteger(state.queryIndex) ? Number(state.queryIndex) : 0;
  const page = Number.isInteger(state.page) && Number(state.page) > 0 ? Number(state.page) : 1;
  const query = queries[queryIndex % queries.length];

  try {
    const result = await ingestSupplierCatalogueBatch(provider, query, page, 12);
    const nextQueryIndex = (queryIndex + 1) % queries.length;
    const nextProvider = nextQueryIndex === 0 ? (provider === "1688" ? "alibaba" : "1688") : provider;
    const nextPage = nextQueryIndex === 0 ? (Number(state[`${nextProvider}Page`]) || 1) : page;
    await stateRef.set({ provider: nextProvider, queryIndex: nextQueryIndex, page: nextPage, [`${provider}Page`]: nextQueryIndex === 0 ? page + 1 : page, updatedAt: new Date() }, { merge: true });
    return NextResponse.json(result);
  } catch (error) {
    console.error("Supplier ingestion batch failed.", { provider, query, page, error: error instanceof Error ? error.message : "unknown error" });
    return NextResponse.json({ error: "Supplier ingestion batch failed." }, { status: 500 });
  }
}
