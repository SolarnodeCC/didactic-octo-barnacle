import { notify } from "../alerts/notify.js";
import { type PipelineDeps } from "../queue/deps.js";

/** Probe timeout: a hung origin must not hold the recovery cron (REQ-NFR-021 AC4). */
export const AVAILABILITY_TIMEOUT_MS = 15_000;
/** Samples needed before a month-to-date share is judged (about 12 hours at 30 minutes). */
export const AVAILABILITY_MIN_SAMPLES = 48;
/** REQ-NFR-017 AC3. */
export const AVAILABILITY_TARGET = 0.995;
/** Probe rows older than this are deleted. */
export const AVAILABILITY_RETENTION_DAYS = 40;

const TARGETS = [
  { Target: "dashboard" as const, Path: "/sign-in", Ok: (status: number) => status === 200 },
  {
    Target: "api" as const,
    Path: "/api/v1/opportunities",
    Ok: (status: number) => status === 200 || status === 401,
  },
];

function originOf(value: string | undefined): string | null {
  const origin = value?.trim() ?? "";
  if (origin === "") return null;
  try {
    const url = new URL(origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

function probeHeaders(deps: PipelineDeps): Record<string, string> | undefined {
  const id = deps.AccessClientId?.trim() ?? "";
  const secret = deps.AccessClientSecret?.trim() ?? "";
  if (id === "" || secret === "") return undefined;
  return {
    "CF-Access-Client-Id": id,
    "CF-Access-Client-Secret": secret,
  };
}

/**
 * True when Cloudflare Access answered with its login page instead of the origin. The probe then
 * says nothing about the origin, so it is neither up nor down (ADR 0199).
 */
function isAccessLogin(response: Response): boolean {
  const location = response.headers.get("location");
  if (response.status !== 302 || location === null) return false;
  try {
    return new URL(location).hostname.endsWith(".cloudflareaccess.com");
  } catch {
    return false;
  }
}

async function probeOne(
  deps: PipelineDeps,
  fetchFn: NonNullable<PipelineDeps["Fetch"]>,
  url: string,
): Promise<{ Ok: boolean; Status: number | null; Blocked: boolean }> {
  try {
    const headers = probeHeaders(deps);
    const response = await fetchFn(url, {
      method: "GET",
      redirect: "manual",
      ...(headers === undefined ? {} : { headers }),
      signal: AbortSignal.timeout(AVAILABILITY_TIMEOUT_MS),
    });
    return { Ok: true, Status: response.status, Blocked: isAccessLogin(response) };
  } catch {
    return { Ok: false, Status: null, Blocked: false };
  }
}

/**
 * Records whether the dashboard and the API answered, and raises `availability-breach` when
 * the month-to-date share is below 99.5 % after enough samples (REQ-NFR-017 AC3, ADR 0186).
 * A probe that Access stops is not a sample: it raises `availability-unmeasured`, because a real
 * outage would go unseen (ADR 0199).
 */
export async function probeAvailability(deps: PipelineDeps): Promise<void> {
  const origin = originOf(deps.SiteOrigin);
  const fetchFn = deps.Fetch;
  if (origin === null || fetchFn === undefined) return;

  const now = deps.Now();
  let measured = 0;
  for (const target of TARGETS) {
    const result = await probeOne(deps, fetchFn, `${origin}${target.Path}`);
    if (result.Blocked) continue;
    measured += 1;
    const ok = result.Ok && result.Status !== null && target.Ok(result.Status);
    await deps.Db.prepare(
      "INSERT INTO availability_probe (id, probed_at, target, ok, status) VALUES (?, ?, ?, ?, ?)",
    )
      .bind(`avp_${deps.NewId()}`, now, target.Target, ok ? 1 : 0, result.Status)
      .run();
  }

  const cutoff = new Date(
    Date.parse(now) - AVAILABILITY_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  await deps.Db.prepare("DELETE FROM availability_probe WHERE probed_at < ?").bind(cutoff).run();

  if (measured < TARGETS.length) {
    await notify(deps, {
      Type: "availability-unmeasured",
      Source: "availability",
      Summary:
        probeHeaders(deps) === undefined
          ? "Availability is not measured: the probe has no Access service token. Set STAGING_ACCESS_CLIENT_ID and STAGING_ACCESS_CLIENT_SECRET and run Staging deploy."
          : "Availability is not measured: Access refuses the service token of the probe. Check the Service Auth policy of the application and the two token secrets.",
    });
  }
  // Without a new sample there is nothing new to judge.
  if (measured === 0) return;

  const month = `${now.slice(0, 7)}-01T00:00:00.000Z`;
  const row = await deps.Db.prepare(
    `SELECT COUNT(*) AS samples, COALESCE(SUM(ok), 0) AS up
     FROM availability_probe WHERE probed_at >= ?`,
  )
    .bind(month)
    .first<{ samples: number; up: number }>();
  const samples = row?.samples ?? 0;
  const up = row?.up ?? 0;
  if (samples < AVAILABILITY_MIN_SAMPLES) return;
  const share = up / samples;
  if (share >= AVAILABILITY_TARGET) return;
  await notify(deps, {
    Type: "availability-breach",
    Source: "availability",
    Summary: `Availability this month is ${(share * 100).toFixed(2)}% of ${samples} probes, below the 99.5% target.`,
  });
}
