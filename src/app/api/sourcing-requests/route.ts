import { NextResponse } from "next/server";
import { getAuthenticatedServerUser } from "@/lib/auth/session";
import { assertSameOrigin } from "@/lib/security/csrf";
import { assertRateLimit } from "@/lib/security/rate-limit";
import { createSourcingRequest } from "@/features/suppliers/sourcing";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await getAuthenticatedServerUser();
    if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    assertRateLimit(`sourcing-request:${user.uid}`, 10, 60_000);
    return NextResponse.json({ request: await createSourcingRequest(user.uid, await request.json()) }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to submit sourcing request.";
    return NextResponse.json({ error: message }, { status: message.startsWith("Too many") ? 429 : 400 });
  }
}
