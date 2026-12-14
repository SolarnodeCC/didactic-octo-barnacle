import { describe, expect, it } from "vitest";
import { EXTERNAL_LINK_REL, safeHttpsUrl } from "./safe";

describe("REQ-NFR-013: safeHttpsUrl", () => {
  it("REQ-NFR-013 AC2: links only an absolute https URL", () => {
    expect(safeHttpsUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHttpsUrl("  https://example.com  ")).toBe("https://example.com/");
  });

  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "http://example.com",
    "//example.com",
    "/relative/path",
    "https://user:pass@example.com",
    "https://exa mple.com",
    "https://example.com/\u0000",
    "",
    `https://example.com/${"a".repeat(3000)}`,
    "not a url",
  ])("REQ-NFR-013 AC2: keeps %j as text", (value) => {
    expect(safeHttpsUrl(value)).toBeNull();
  });

  it("REQ-NFR-013 AC2: external links carry noopener, noreferrer, and nofollow", () => {
    expect(EXTERNAL_LINK_REL.split(" ").sort()).toEqual(["nofollow", "noopener", "noreferrer"]);
  });
});
