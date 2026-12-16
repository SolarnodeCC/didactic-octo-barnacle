import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import { contentSecurityPolicy } from "./lib/csp.js";

const require = createRequire(import.meta.url);
const read = (path: string) => readFileSync(path, "utf8");

const layout = read(new URL("./app/layout.tsx", import.meta.url).pathname);
const globals = read(new URL("./app/globals.css", import.meta.url).pathname);

const PACKAGES = {
  "--font-sans": "@fontsource-variable/source-sans-3",
  "--font-display": "@fontsource-variable/source-serif-4",
};

function firstFamily(token: string): string {
  const match = new RegExp(`${token}:\\s*"([^"]+)"`).exec(globals);
  if (match?.[1] === undefined) throw new Error(`token ${token} not found`);
  return match[1];
}

describe("REQ-NFR-013 AC3: the fonts of ADR 0024 are self-hosted (ADR 0176)", () => {
  it.each(Object.entries(PACKAGES))(
    "REQ-NFR-013 AC3: %s starts with a family that an imported package serves from the dashboard's origin",
    (token, pkg) => {
      expect(layout).toContain(`import "${pkg}";`);
      const css = read(require.resolve(pkg));
      const families = new Set([...css.matchAll(/font-family:\s*'([^']+)'/g)].map((m) => m[1]));
      expect(families).toEqual(new Set([firstFamily(token)]));
      const sources = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1] ?? "");
      expect(sources.length).toBeGreaterThan(0);
      for (const source of sources) expect(source).toMatch(/^\.\/files\/[\w-]+\.woff2$/);
    },
  );

  it("REQ-NFR-013 AC3: the policy loads fonts from the dashboard's own origin only", () => {
    expect(contentSecurityPolicy("nonce")).toContain("font-src 'self'");
  });
});
