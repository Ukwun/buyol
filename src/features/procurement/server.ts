import "server-only";

import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import { getAuthenticatedServerUser } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/permissions";
import { makeMoney } from "@/lib/money";
import type { ProcurementTaskDocument } from "@/types/firestore";

const moneyInput = z.object({ amountMinor: z.number().int().safe(), currency: z.string().length(3) });
const updateSchema = z.object({
  status: z.enum(["paid_awaiting_procurement", "ordered", "shipped", "delivered", "exception", "cancelled"]).optional(),
  supplierOrderReference: z.string().trim().max(160).optional(),
  actualPurchaseCost: moneyInput.optional(),
  trackingNumber: z.string().trim().max(160).optional(),
});

export async function updateProcurementTask(taskId: string, rawInput: unknown) {
  const user = await getAuthenticatedServerUser();
  if (!user || !(await isPlatformAdmin(user.uid))) throw new Error("Administrative access required.");
  const id = z.string().min(1).max(160).parse(taskId);
  const input = updateSchema.parse(rawInput);
  const ref = getFirebaseAdminFirestore().collection("procurementTasks").doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists) throw new Error("Procurement task was not found.");
  const patch: Partial<ProcurementTaskDocument> = { ...input, actualPurchaseCost: input.actualPurchaseCost ? makeMoney(input.actualPurchaseCost.amountMinor, input.actualPurchaseCost.currency) : undefined, updatedAt: Timestamp.now() };
  await ref.update(patch);
  return { id, status: input.status ?? snapshot.data()?.status };
}
