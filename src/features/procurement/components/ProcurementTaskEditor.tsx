"use client";

import { useState } from "react";
import { Button, Card, CardBody } from "@/components/ui";
import { Input, Select } from "@/components/forms";
import styles from "./ProcurementTaskEditor.module.css";

export const procurementAdminStatuses = ["paid_awaiting_procurement", "purchased_from_supplier", "international_shipping", "arrived_in_nigeria", "out_for_delivery", "delivered", "cancelled", "refund_pending", "refunded"] as const;
export type ProcurementAdminStatus = (typeof procurementAdminStatuses)[number];

export interface ProcurementTaskEditorProps {
  taskId: string;
  status: string;
  supplierOrderReference?: string;
  actualPurchaseCost?: { amountMinor: number; currency: string };
  procurementDate?: string;
}

function label(value: string) { return value.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase()); }

export function ProcurementTaskEditor({ taskId, status, supplierOrderReference = "", actualPurchaseCost, procurementDate = "" }: ProcurementTaskEditorProps) {
  const [nextStatus, setNextStatus] = useState(status);
  const [reference, setReference] = useState(supplierOrderReference);
  const [cost, setCost] = useState(actualPurchaseCost?.amountMinor.toString() ?? "");
  const [currency, setCurrency] = useState(actualPurchaseCost?.currency ?? "NGN");
  const [date, setDate] = useState(procurementDate);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true); setMessage("");
    try {
      const response = await fetch(`/api/admin/procurement/${encodeURIComponent(taskId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: nextStatus, supplierOrderReference: reference || undefined, actualPurchaseCost: cost ? { amountMinor: Number(cost), currency: currency.toUpperCase() } : undefined, procurementDate: date || undefined }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Unable to save procurement details.");
      setMessage("Saved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to save procurement details."); } finally { setSaving(false); }
  }

  return <Card className={styles.editor}><CardBody><div className={styles.grid}>
    <label>Status<Select value={nextStatus} onChange={(event) => setNextStatus(event.target.value)} disabled={saving}>{procurementAdminStatuses.map((value) => <option key={value} value={value}>{label(value)}</option>)}</Select></label>
    <label>Supplier order reference<Input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={160} disabled={saving} /></label>
    <label>Actual purchase cost (minor units)<Input inputMode="numeric" value={cost} onChange={(event) => setCost(event.target.value)} disabled={saving} /></label>
    <label>Currency<Input value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} maxLength={3} disabled={saving} /></label>
    <label>Procurement date<Input type="date" value={date} onChange={(event) => setDate(event.target.value)} disabled={saving} /></label>
  </div><div className={styles.actions}><Button type="button" size="small" onClick={save} loading={saving}>Save procurement update</Button>{message ? <span role="status">{message}</span> : null}</div></CardBody></Card>;
}
