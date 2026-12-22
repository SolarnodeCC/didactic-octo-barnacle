import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";

/**
 * Helpers of the end-to-end tests (ADR 0177): a signed-in context per role from the seeded
 * sessions, the WCAG 2.2 A and AA check of axe-core on the rendered page in a real browser
 * (REQ-DASH-006 AC1, with the layout rules such as color contrast that jsdom cannot run), and a
 * record of every content security policy violation and every dialog (REQ-NFR-013).
 */

export type Role = "viewer" | "analyst" | "admin" | "fresh" | "spare" | "returning";

type AxeResults = { violations: { id: string; nodes: { target: string[] }[] }[] };

// What the page functions below add to the page: axe-core, and the bridge that reports policy
// violations back to the test.
declare global {
  interface Window {
    axe: { run: (context: Document, options: unknown) => Promise<AxeResults> };
    __reportViolation: (text: string) => void;
  }
}

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const AXE_SOURCE = readFileSync(createRequire(import.meta.url).resolve("axe-core"), "utf8");

function session(role: Role): string {
  const sessions: unknown = JSON.parse(process.env.E2E_SESSIONS ?? "{}");
  const token =
    typeof sessions === "object" && sessions !== null && role in sessions
      ? Object.entries(sessions).find(([key]) => key === role)?.[1]
      : undefined;
  if (typeof token !== "string") throw new Error(`no seeded session for ${role}`);
  return token;
}

export async function signIn(context: BrowserContext, role: Role, baseURL: string): Promise<void> {
  await signInWith(context, session(role), baseURL);
}

/** Sets a session cookie the seed generated, including an ended one (REQ-DASH-014 AC2). */
export async function signInWith(
  context: BrowserContext,
  token: string,
  baseURL: string,
): Promise<void> {
  // A `__Host-` cookie has no Domain attribute: a host-only cookie of the test origin.
  await context.addCookies([
    {
      name: "__Host-session",
      value: token,
      domain: new URL(baseURL).hostname,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

export function expiredSession(): string {
  const token = process.env.E2E_EXPIRED_SESSION;
  if (token === undefined || token === "") throw new Error("no expired session");
  return token;
}

type Links = Record<"SignIn" | "Invitation" | "Return" | "Leaving", string>;

export function links(): Links {
  const parsed: unknown = JSON.parse(process.env.E2E_LINKS ?? "{}");
  const link = (name: string): string => {
    const value: unknown = Object.entries(parsed ?? {}).find(([key]) => key === name)?.[1];
    if (typeof value !== "string") throw new Error(`no seeded link ${name}`);
    return value;
  };
  return {
    SignIn: link("SignIn"),
    Invitation: link("Invitation"),
    Return: link("Return"),
    Leaving: link("Leaving"),
  };
}

/** What the API and dashboard Workers wrote to their log so far. */
export function workerLog(): string {
  return readFileSync(process.env.E2E_LOG ?? "", "utf8");
}

export type Watch = { Violations: string[]; Dialogs: string[] };

export async function watch(page: Page): Promise<Watch> {
  const seen: Watch = { Violations: [], Dialogs: [] };
  await page.exposeFunction("__reportViolation", (text: string) => seen.Violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__reportViolation(
        `${event.violatedDirective} ${event.blockedURI} ${event.sourceFile}:${event.lineNumber}:${event.columnNumber} ${event.sample}`,
      );
    });
  });
  page.on("dialog", (dialog) => {
    seen.Dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  return seen;
}

export type Violation = { id: string; targets: string[] };

export async function accessibilityViolations(page: Page): Promise<Violation[]> {
  await page.evaluate(AXE_SOURCE);
  return page.evaluate(async (tags) => {
    const results = await window.axe.run(document, { runOnly: { type: "tag", values: tags } });
    return results.violations.map((violation) => ({
      id: violation.id,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    }));
  }, WCAG_22_AA);
}

type Fixtures = { seen: Watch; as: (role: Role) => Promise<void> };

export const test = base.extend<Fixtures>({
  seen: async ({ page }, use) => {
    const seen = await watch(page);
    await use(seen);
    expect(seen.Violations, "content security policy violations").toEqual([]);
    expect(seen.Dialogs, "dialogs opened by page content").toEqual([]);
  },
  as: async ({ context, baseURL }, use) => {
    await use((role) => signIn(context, role, baseURL ?? ""));
  },
});

export { expect };
