export default async function reconcileCommerce(request: Request): Promise<void> {
  const event = await request.json() as { next_run?: unknown };
  if (typeof event.next_run !== "string") {
    throw new Error("Netlify did not provide the scheduled invocation timestamp.");
  }

  const siteUrl = process.env.URL;
  const token = process.env.BUYLO_SCHEDULED_JOBS_TOKEN;
  if (!siteUrl || !token) {
    throw new Error("Netlify URL and BUYLO_SCHEDULED_JOBS_TOKEN must be configured.");
  }

  const endpoint = new URL("/api/internal/jobs/reconcile", siteUrl);
  if (endpoint.protocol !== "https:") {
    throw new Error("The scheduled job requires the published HTTPS site URL.");
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    throw new Error(`Scheduled reconciliation endpoint returned HTTP ${response.status}.`);
  }

  const result = await response.json() as { checked?: number; repaired?: number; exceptions?: number };
  console.info("Commerce reconciliation completed.", {
    nextRun: event.next_run,
    checked: result.checked,
    repaired: result.repaired,
    exceptions: result.exceptions,
  });

  const ingestionEndpoint = new URL("/api/internal/jobs/supplier-ingestion", siteUrl);
  const ingestionResponse = await fetch(ingestionEndpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(50_000),
  });
  if (!ingestionResponse.ok) {
    throw new Error(`Scheduled supplier ingestion returned HTTP ${ingestionResponse.status}.`);
  }
  console.info("Supplier ingestion batch completed.", await ingestionResponse.json());
}

export const config = {
  schedule: "*/15 * * * *",
};
