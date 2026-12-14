import { describe, expect, it } from "vitest";
import { safeNextPath, signInPath } from "./next-path";

describe("REQ-DASH-014: safeNextPath", () => {
  it("REQ-DASH-014 AC2: keeps a path of this site with its query", () => {
    expect(safeNextPath("/opportunities?band=High")).toBe("/opportunities?band=High");
    expect(safeNextPath("/")).toBe("/");
  });

  it.each([
    null,
    undefined,
    "",
    "https://evil.example/",
    "//evil.example/",
    "/\\evil.example",
    "/a b",
    "javascript:alert(1)",
    "opportunities",
    "/auth/link/continue",
    "/api/v1/opportunities",
    "/sign-in",
    `/${"a".repeat(600)}`,
  ])("REQ-DASH-014 AC2: refuses %j as a return target", (value) => {
    expect(safeNextPath(value)).toBeNull();
  });

  it("REQ-DASH-014 AC2: keeps encoded characters encoded, so a path cannot split a header", () => {
    expect(safeNextPath("/%0d%0aSet-Cookie:x")).toBe("/%0d%0aSet-Cookie:x");
  });
});

describe("REQ-DASH-014: signInPath", () => {
  it("REQ-DASH-014 AC2: carries the requested page and whether the session ended", () => {
    expect(signInPath("/opportunities?band=High", true)).toBe(
      "/sign-in?expired=1&next=%2Fopportunities%3Fband%3DHigh",
    );
    expect(signInPath("/", false)).toBe("/sign-in");
    expect(signInPath("https://evil.example/", true)).toBe("/sign-in?expired=1");
    expect(signInPath(null, false)).toBe("/sign-in");
  });
});
