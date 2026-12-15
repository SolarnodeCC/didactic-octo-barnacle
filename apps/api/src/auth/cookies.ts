/**
 * The session and CSRF cookies (REQ-ACC-004 AC4, REQ-NFR-014, ADR 0016). Both use the `__Host-`
 * prefix, so they are `Secure`, have `Path=/`, and cannot be set for another host. The session
 * cookie is `HttpOnly`; the CSRF cookie is readable, so the page can copy it into a header.
 */

export const SESSION_COOKIE = "__Host-session";
export const CSRF_COOKIE = "__Host-csrf";

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie");
  if (!header) {
    return null;
  }
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      return value === "" ? null : value;
    }
  }
  return null;
}

export function sessionCookie(value: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function csrfCookie(value: string, maxAgeSeconds: number): string {
  return `${CSRF_COOKIE}=${value}; Path=/; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}
