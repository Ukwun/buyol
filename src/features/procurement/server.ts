import "server-only";

import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";
import { getAuthenticatedServerUser } from "@/lib/auth/session";
import { isPlatformAdmin } from "@/lib/permissions";
import { makeMoney } from "@/lib/money";
import type { ProcurementTaskDocument, ProductImage, VendorOrderDocument } from "@/types/firestore";
import type { Money } from "@/types/money";

const moneyInput = z.object({ amountMinor: z.number().int().safe(), currency: z.string().length(3).regex(/^[A-Z]{3}$/) });
const adminStatuses = ["paid_awaiting_procurement", "purchased_from_supplier", "international_shipping", "arrived_in_nigeria", "out_for_delivery", "delivered", "cancelled", "refund_pending", "refunded"] as const;
const updateSchema = z.object({ status: z.enum(adminStatuses).optional(), supplierOrderReference: z.string().trim().max(160).optional(), actualPurchaseCost: moneyInput.optional(), procurementDate: z.string().date().optional() });
const transitions: Record<(typeof adminStatuses)[number], readonly string[]> = {
  paid_awaiting_procurement: ["paid_awaiting_procurement", "purchased_from_supplier", "cancelled", "refund_pending"], purchased_from_supplier: ["purchased_from_supplier", "international_shipping", "cancelled", "refund_pending"], international_shipping: ["international_shipping", "arrived_in_nigeria", "refund_pending"], arrived_in_nigeria: ["arrived_in_nigeria", "out_for_delivery", "refund_pending"], out_for_delivery: ["out_for_delivery", "delivered"], delivered: ["delivered", "refund_pending"], cancelled: ["cancelled"], refund_pending: ["refund_pending", "refunded"], refunded: ["refunded"],
};

async function requireAdmin() { const user = await getAuthenticatedServerUser(); if (!user || !(await isPlatformAdmin(user.uid))) throw new Error("Administrative access required."); }
function orderStatusForTask(status: string): string | undefined { return ["paid_awaiting_procurement", "purchased_from_supplier", "international_shipping", "arrived_in_nigeria", "out_for_delivery", "delivered", "cancelled", "refund_pending", "refunded"].includes(status) ? status : undefined; }
function aggregateOrderStatus(statuses: string[]): string {
  if (statuses.length > 0 && statuses.every((status) => status === "refunded")) return "refunded";
  if (statuses.includes("refund_pending")) return "refund_pending";
  if (statuses.length > 0 && statuses.every((status) => status === "cancelled")) return "cancelled";
  if (statuses.length > 0 && statuses.every((status) => status === "delivered")) return "delivered";
  for (const status of ["out_for_delivery", "arrived_in_nigeria", "international_shipping", "purchased_from_supplier", "paid_awaiting_procurement"] as const) if (statuses.includes(status)) return status;
  return "paid_awaiting_procurement";
}

export async function updateProcurementTask(taskId: string, rawInput: unknown) {
  await requireAdmin(); const id = z.string().min(1).max(160).parse(taskId); const input = updateSchema.parse(rawInput); const db = getFirebaseAdminFirestore(); const taskRef = db.collection("procurementTasks").doc(id); const now = Timestamp.now(); let resultingStatus: string | undefined;
  await db.runTransaction(async (transaction) => {
    const taskSnapshot = await transaction.get(taskRef); if (!taskSnapshot.exists) throw new Error("Procurement task was not found."); const task = { id: taskSnapshot.id, ...taskSnapshot.data() } as ProcurementTaskDocument; const requestedStatus = input.status;
    if (requestedStatus && requestedStatus !== task.status) { const allowed = transitions[task.status as (typeof adminStatuses)[number]]; if (!allowed?.includes(requestedStatus)) throw new Error(`Invalid procurement status transition from ${task.status}.`); }
    const nextStatus = requestedStatus ?? task.status; const parentRef = db.collection("orders").doc(task.parentOrderId); const vendorRef = db.collection("vendorOrders").doc(task.vendorOrderId); const parentTasksQuery = db.collection("procurementTasks").where("parentOrderId", "==", task.parentOrderId); const vendorTasksQuery = db.collection("procurementTasks").where("vendorOrderId", "==", task.vendorOrderId); const [parentSnapshot, vendorSnapshot, parentTasksSnapshot, vendorTasksSnapshot] = await Promise.all([transaction.get(parentRef), transaction.get(vendorRef), transaction.get(parentTasksQuery), transaction.get(vendorTasksQuery)]);
    const taskPatch: Record<string, unknown> = { updatedAt: now }; if (requestedStatus) taskPatch.status = requestedStatus; if (input.supplierOrderReference !== undefined) taskPatch.supplierOrderReference = input.supplierOrderReference; if (input.actualPurchaseCost) taskPatch.actualPurchaseCost = makeMoney(input.actualPurchaseCost.amountMinor, input.actualPurchaseCost.currency); if (input.procurementDate) taskPatch.procurementDate = Timestamp.fromDate(new Date(`${input.procurementDate}T00:00:00.000Z`)); transaction.update(taskRef, taskPatch);
    const taskStatuses = parentTasksSnapshot.docs.map((document) => document.id === id ? nextStatus : String(document.data().status)); const vendorTaskStatuses = vendorTasksSnapshot.docs.map((document) => document.id === id ? nextStatus : String(document.data().status)); const orderStatus = orderStatusForTask(aggregateOrderStatus(taskStatuses)); const vendorOrderStatus = orderStatusForTask(aggregateOrderStatus(vendorTaskStatuses)); if (parentSnapshot.exists && orderStatus) transaction.update(parentRef, { orderStatus, updatedAt: now }); if (vendorSnapshot.exists && vendorOrderStatus) transaction.update(vendorRef, { orderStatus: vendorOrderStatus, updatedAt: now });
    transaction.create(parentRef.collection("events").doc(`procurement_${id}_${now.toMillis()}`), { type: "procurement_status_changed", procurementTaskId: id, status: nextStatus, createdAt: now }); resultingStatus = nextStatus;
  });
  return { id, status: resultingStatus };
}

export interface ProcurementTaskAdminView { task: ProcurementTaskDocument; title: string; variantTitle?: string; image?: ProductImage; sourcePrice?: Money; }
export async function listProcurementTasksForAdmin(): Promise<ProcurementTaskAdminView[]> {
  await requireAdmin(); const db = getFirebaseAdminFirestore(); const snapshot = await db.collection("procurementTasks").orderBy("createdAt", "desc").limit(100).get();
  return Promise.all(snapshot.docs.map(async (document) => { const task = { id: document.id, ...document.data() } as ProcurementTaskDocument; const vendorSnapshot = await db.collection("vendorOrders").doc(task.vendorOrderId).get(); const vendorOrder = vendorSnapshot.exists ? ({ id: vendorSnapshot.id, ...vendorSnapshot.data() } as VendorOrderDocument) : undefined; const item = vendorOrder?.items.find((entry) => entry.listingId === task.listingId && entry.variantId === task.selectedVariantId) ?? vendorOrder?.items.find((entry) => entry.listingId === task.listingId); return { task, title: item?.title ?? "Product unavailable", variantTitle: item?.variantTitle, image: item?.productImageSnapshot?.[0], sourcePrice: item?.supplierPriceSnapshot }; }));
}
