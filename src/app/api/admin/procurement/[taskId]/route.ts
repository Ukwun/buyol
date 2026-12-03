import { NextResponse } from "next/server";
import { assertSameOrigin } from "@/lib/security/csrf";
import { updateProcurementTask } from "@/features/procurement/server";

export async function PATCH(request: Request, context: { params: Promise<{ taskId: string }> }) {
  try {
    assertSameOrigin(request);
    const { taskId } = await context.params;
    return NextResponse.json(await updateProcurementTask(taskId, await request.json()));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to update procurement task." }, { status: 400 });
  }
}
