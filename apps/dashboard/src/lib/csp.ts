/**
 * The security headers of every dashboard page (REQ-NFR-013 AC3, ADR 0016, ADR 0159). Next.js
 * hydrates a page with inline scripts, so each response allows exactly its own scripts by a
 * nonce; no other inline script runs.
 */

/** A fresh nonce: 16 random bytes in base64. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** The Content Security Policy of a page. */
export function contentSecurityPolicy(nonce: string): string {
  const script = [`'self'`, `'nonce-${nonce}'`, `'strict-dynamic'`];
  return [
    `default-src 'self'`,
    `script-src ${script.join(" ")}`,
    // Allowed until the design system has an extracted style path (ADR 0024).
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data:`,
    `font-src 'self'`,
    `connect-src 'self'`,
    `frame-ancestors 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `object-src 'none'`,
  ].join("; ");
}

/** The headers every page response carries besides the policy. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};
