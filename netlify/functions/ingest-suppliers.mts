export default async function ingestSuppliers(request: Request): Promise<void> {
  const event = await request.json() as { next_run?: unknown };
  if (typeof event.next_run !== "string") throw new Error("Netlify did not provide the scheduled invocation timestamp.");

  const siteUrl = process.env.URL;
  const token = process.env.BUYLO_SCHEDULED_JOBS_TOKEN;
  if (!siteUrl || !token) throw new Error("Netlify URL and BUYLO_SCHEDULED_JOBS_TOKEN must be configured.");

  const endpoint = new URL("/api/internal/jobs/supplier-ingestion", siteUrl);
  if (endpoint.protocol !== "https:") throw new Error("Supplier ingestion requires the published HTTPS site URL.");

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(50_000),
  });
  if (!response.ok) throw new Error(`Supplier ingestion endpoint returned HTTP ${response.status}.`);
  console.info("Supplier ingestion invocation completed.", { nextRun: event.next_run, result: await response.json() });
}

export const config = {
  schedule: "*/15 * * * *",
};
