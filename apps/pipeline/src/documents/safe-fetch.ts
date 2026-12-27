import { retryAfterMs } from "../http/retry.js";
import { checkPdfUrl } from "./url-policy.js";

export type PdfFetchLimits = {
  MaxBytes: number;
  /** One deadline for all redirects and the whole body. */
  TimeoutMs: number;
  MaxRedirects: number;
  AllowedHosts: readonly string[];
  /** Hosts allowed by exact name: those that have served a stored PDF (ADR 0119). */
  ExactHosts?: ReadonlySet<string>;
  /** Refuse hosts that no list names, even when the lists are empty (ADR 0119). */
  RequireAllowlist?: boolean;
};

export type PdfFetchErrorCode =
  | "blocked-url"
  | "too-large"
  | "timeout"
  | "not-pdf"
  | "http-status"
  | "too-many-redirects"
  | "network";

/**
 * `Permanent` errors will fail again for the same URL, so the message is completed
 * without a retry. The others (timeout, network, 429, 5xx) are retried by the queue.
 */
export class PdfFetchError extends Error {
  constructor(
    message: string,
    readonly Code: PdfFetchErrorCode,
    readonly Permanent: boolean,
    /** HTTP status of a refused response, so the queue can wait longer after a 429. */
    readonly Status: number | null = null,
    /** Seconds from the `Retry-After` header of that response, when it had one. */
    readonly RetryAfterSeconds: number | null = null,
    /**
     * The host a `blocked-url` refusal was about: the first URL's host or a redirect
     * target's. Logged by name so the allowlist can be reviewed (ADR 0029, ADR 0119).
     */
    readonly Host: string | null = null,
  ) {
    super(message);
    this.name = "PdfFetchError";
  }
}

/** The lower-case host of a URL, or null when it does not parse. */
function hostOf(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export type FetchedPdf = { Bytes: Uint8Array<ArrayBuffer>; FinalUrl: string };

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Reads the body up to `maxBytes`. When the server declares a `content-length`, the bytes go
 * straight into one buffer of that size, so a 25 MB file needs 25 MB instead of the chunks
 * plus a copy (ADR 0047). A body that turns out longer than declared, for example a
 * compressed transfer, falls back to collecting chunks; the size limit holds either way.
 */
async function readCapped(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
  declaredBytes: number | null = null,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new PdfFetchError("response has no body", "not-pdf", true);
  }
  let buffer: Uint8Array<ArrayBuffer> | null =
    declaredBytes !== null && declaredBytes > 0 && declaredBytes <= maxBytes
      ? new Uint8Array(declaredBytes)
      : null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      if (signal.aborted) {
        throw new PdfFetchError("download timed out", "timeout", false);
      }
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (total + value.byteLength > maxBytes) {
        throw new PdfFetchError(`file is larger than ${maxBytes} bytes`, "too-large", true);
      }
      if (buffer && total + value.byteLength > buffer.byteLength) {
        // More than declared: keep what was read and collect the rest as chunks.
        chunks.push(buffer.subarray(0, total));
        buffer = null;
      }
      if (buffer) {
        buffer.set(value, total);
      } else {
        chunks.push(value);
      }
      total += value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof PdfFetchError) {
      throw error;
    }
    throw new PdfFetchError(
      signal.aborted ? "download timed out" : "download failed",
      signal.aborted ? "timeout" : "network",
      false,
    );
  }
  if (buffer) {
    // Shorter than declared: a view of the bytes that arrived, without a copy.
    return total === buffer.byteLength ? buffer : buffer.subarray(0, total);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * The only code that downloads PDFs (REQ-DATA-010 AC4): https and public hosts only,
 * every redirect checked again, a size limit, one overall timeout, and a content-type
 * check backed by the file's first bytes. Cookies and credentials are never sent.
 */
export function createPdfFetcher(options: {
  Fetch: typeof fetch;
  Limits: PdfFetchLimits;
}): (url: string) => Promise<FetchedPdf> {
  const { Fetch: fetchFn, Limits: limits } = options;

  return async (startUrl) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.TimeoutMs);
    try {
      let current = startUrl;
      for (let hop = 0; hop <= limits.MaxRedirects; hop += 1) {
        const check = checkPdfUrl(current, {
          AllowedHosts: limits.AllowedHosts,
          ...(limits.ExactHosts ? { ExactHosts: limits.ExactHosts } : {}),
          ...(limits.RequireAllowlist ? { RequireAllowlist: true } : {}),
        });
        if (!check.Ok) {
          throw new PdfFetchError(
            `URL refused: ${check.Reason}`,
            "blocked-url",
            true,
            null,
            null,
            hostOf(current),
          );
        }

        let response: Response;
        try {
          response = await fetchFn(check.Url.toString(), {
            method: "GET",
            redirect: "manual",
            signal: controller.signal,
            headers: { accept: "application/pdf" },
          });
        } catch {
          throw controller.signal.aborted
            ? new PdfFetchError("request timed out", "timeout", false)
            : new PdfFetchError("request failed", "network", false);
        }

        if (REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel().catch(() => undefined);
          if (!location) {
            throw new PdfFetchError("redirect without a location", "http-status", true);
          }
          const target = URL.canParse(location, check.Url.toString())
            ? new URL(location, check.Url)
            : null;
          if (!target) {
            // A location that is no URL stays wrong on a retry (REQ-DATA-004 AC5).
            throw new PdfFetchError(
              "redirect to an invalid URL",
              "blocked-url",
              true,
              null,
              null,
              check.Url.hostname,
            );
          }
          current = target.toString();
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          const waitMs = retryAfterMs(response);
          throw new PdfFetchError(
            `HTTP ${response.status}`,
            "http-status",
            !isRetryableStatus(response.status),
            response.status,
            waitMs === null ? null : Math.ceil(waitMs / 1000),
          );
        }

        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        if (!contentType.startsWith("application/pdf")) {
          await response.body?.cancel().catch(() => undefined);
          throw new PdfFetchError(`content type is not application/pdf`, "not-pdf", true);
        }
        const header = response.headers.get("content-length");
        const declared = header !== null && /^\d+$/u.test(header.trim()) ? Number(header) : null;
        if (declared !== null && declared > limits.MaxBytes) {
          await response.body?.cancel().catch(() => undefined);
          throw new PdfFetchError(
            `file is larger than ${limits.MaxBytes} bytes`,
            "too-large",
            true,
          );
        }

        const bytes = await readCapped(response, limits.MaxBytes, controller.signal, declared);
        if (!PDF_MAGIC.every((byte, index) => bytes[index] === byte)) {
          throw new PdfFetchError("file does not start with %PDF-", "not-pdf", true);
        }
        return { Bytes: bytes, FinalUrl: check.Url.toString() };
      }
      throw new PdfFetchError(
        `more than ${limits.MaxRedirects} redirects`,
        "too-many-redirects",
        true,
      );
    } finally {
      clearTimeout(timer);
    }
  };
}
