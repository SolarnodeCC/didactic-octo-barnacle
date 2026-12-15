/**
 * Safe rendering of model and source text (REQ-NFR-013, ADR 0016). Text is always rendered by
 * React as text; this module decides when a URL may become a link.
 */

/** The `rel` of every link to an external site (REQ-NFR-013 AC2). */
export const EXTERNAL_LINK_REL = "noopener noreferrer nofollow";

const MAX_URL_LENGTH = 2048;

/** True when the value holds whitespace or a control character (U+0000 to U+001F, U+007F). */
export function hasSpaceOrControl(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f || /\s/u.test(char)) return true;
  }
  return false;
}

/**
 * The URL to link to, or null when the value must stay text: only an absolute `https` URL
 * without credentials becomes a link (REQ-NFR-013 AC2).
 */
export function safeHttpsUrl(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) return null;
  // Control characters and whitespace inside a URL are a known way to smuggle a scheme.
  if (hasSpaceOrControl(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.href;
}
