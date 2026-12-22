import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeView } from "./components/home-view";
import { PrivacyView, SupportView, TermsView } from "./components/legal-views";
import { CreateAccountView, ErrorView, NotFoundView, SignInView } from "./components/views";
import { supportAddress } from "./lib/env";
import { PROCESSORS, RETENTION, TERMS } from "./lib/legal";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function page(view: ReactElement): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <title>Research Opportunities</title>
      </head>
      <body>{view}</body>
    </html>,
  )}`;
}

const ME: SignedInUser = {
  Kind: "user",
  OrganizationId: "org_1",
  User: {
    Id: "usr_1",
    Email: "ada@example.com",
    Name: "Ada",
    Role: "viewer",
    Status: "active",
    CreatedAt: "2026-12-14T00:00:00.000Z",
  },
};

const EMPTY_HOME = {
  Kind: "ok",
  Home: {
    LastVisitAt: null,
    SinceLastVisit: null,
    TotalScored: 0,
    Top: [],
    LatestDataUpdateAt: null,
  },
} satisfies Parameters<typeof HomeView>[0]["result"];

/** The rows of the first markdown table under a heading of docs/kt/architecture/privacy.md. */
function privacyTable(heading: string): string[][] {
  const text = readFileSync(resolve(ROOT, "docs/kt/architecture/privacy.md"), "utf8");
  const lines = (text.split(`## ${heading}\n`)[1] ?? "").split("\n");
  const start = lines.findIndex((line) => line.startsWith("|"));
  const end = lines.findIndex((line, index) => index > start && !line.startsWith("|"));
  return lines
    .slice(start, end)
    .slice(2)
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
}

function firstWord(text: string): string {
  return (text.split(/[\s,]/u)[0] ?? "").toLowerCase();
}

describe("REQ-ACC-011: legal pages and support contact", () => {
  it("REQ-ACC-011 AC1: every page links the terms, the privacy policy, and support in its footer", () => {
    const views: ReactElement[] = [
      <SignInView key="sign-in" next={null} expired={false} />,
      <CreateAccountView key="create" email="ada@example.com" termsVersion="terms-1" />,
      <NotFoundView key="not-found" />,
      <ErrorView key="error" reference="ref_1" />,
      <HomeView key="home" me={ME} result={EMPTY_HOME} />,
      <TermsView key="terms" />,
      <PrivacyView key="privacy" />,
      <SupportView key="support" email={null} />,
    ];
    for (const view of views) {
      const html = page(view);
      const footer = html.slice(html.indexOf("<footer"));
      for (const href of ["/legal/terms", "/legal/privacy", "/support"]) {
        expect(footer).toContain(`href="${href}"`);
      }
    }
  });

  it("REQ-ACC-011 AC1, AC3: the create-account screen links the terms and the privacy policy it accepts", async () => {
    const { document, violations } = await checkAccessibility(
      page(<CreateAccountView email="ada@example.com" termsVersion={TERMS.Version} />),
    );
    expect(violations).toEqual([]);
    const label = document.querySelector('label[for="terms"]');
    expect(label?.querySelector('a[href="/legal/terms"]')).not.toBeNull();
    expect(label?.querySelector('a[href="/legal/privacy"]')).not.toBeNull();
    expect(label?.textContent).toContain(`version ${TERMS.Version}`);
  });

  it("REQ-ACC-011 AC3: the terms version on the page is the one the API stores with a new account", () => {
    const config = readFileSync(resolve(ROOT, "apps/api/src/auth/config.ts"), "utf8");
    expect(config).toContain(`TermsVersion: "${TERMS.Version}"`);
  });

  it("REQ-ACC-011 AC2: the privacy policy names every processor of the privacy document", async () => {
    const { document, violations } = await checkAccessibility(page(<PrivacyView />));
    expect(violations).toEqual([]);
    const documented = privacyTable("Processors").map((row) => firstWord(row[0] ?? ""));
    expect(PROCESSORS.map((processor) => firstWord(processor.Name))).toEqual(documented);
    const text = document.body.textContent ?? "";
    for (const processor of PROCESSORS) expect(text).toContain(processor.Name);
    expect(text).toContain("Resend");
    expect(text).toContain("Model providers receive publication text and prompts");
    expect(text).toContain("An author can ask support to erase their record");
  });

  it("REQ-ACC-008 AC4: the privacy policy states what is stored about a user, why, and for how long", async () => {
    const { document } = await checkAccessibility(page(<PrivacyView />));
    const section = (title: string) =>
      [...document.querySelectorAll("section")].find(
        (candidate) => candidate.querySelector("h2")?.textContent === title,
      )?.textContent ?? "";
    const stored = section("What we store about you");
    // The account columns of the schema test of REQ-NFR-009, in plain words.
    for (const data of [
      "name",
      "email address",
      "role",
      "sign-in records",
      "sessions",
      "score reviews",
      "decisions",
      "audit events",
    ]) {
      expect(stored, data).toContain(data);
    }
    const why = section("Why we store it");
    for (const reason of ["to provide the account you were invited to", "security"]) {
      expect(why, reason).toContain(reason);
    }
    const kept = section("How long we keep it");
    for (const data of [
      "Your name, email address, and role",
      "Your score reviews and decisions",
      "Sign-in records and sessions",
      "Audit events",
    ]) {
      expect(kept, data).toContain(data);
    }
    expect(section("Authors of publications")).toContain("to show where an opportunity comes from");
  });

  it("REQ-NFR-015 AC3: the privacy policy states the longest time a deleted record stays in a backup", () => {
    expect(page(<PrivacyView />)).toContain(
      "A deleted record can remain in a backup for at most 30 days",
    );
  });

  it("REQ-ACC-011 AC2, REQ-NFR-015: the privacy policy states the retention period of each data class", () => {
    const documented = privacyTable("Retention");
    expect(RETENTION).toHaveLength(documented.length);
    documented.forEach(([what = "", period = ""], index) => {
      const shown = RETENTION[index];
      expect(firstWord(shown?.What ?? "")).toBe(firstWord(what));
      const duration = /\d+ (?:months|days)/u.exec(period)?.[0];
      if (duration !== undefined) expect(shown?.Period).toContain(duration);
    });
    const html = page(<PrivacyView />);
    expect(html).toContain("Sign-in records and sessions");
    expect(html).toContain("6 months");
    expect(html).toContain("Backups");
    expect(html).toContain("30 days");
  });

  it("REQ-ACC-011, REQ-DASH-006 AC1: the terms page shows its version and date and says it is a non-commercial tool", async () => {
    const { document, violations } = await checkAccessibility(page(<TermsView />));
    expect(violations).toEqual([]);
    const text = document.body.textContent ?? "";
    expect(text).toContain(`Version ${TERMS.Version}, 15 Dec 2026`);
    expect(document.querySelector('[role="note"]')?.textContent).toContain("non-commercial");
    expect(document.querySelector('[role="note"]')?.textContent).not.toContain("Draft");
  });

  it("REQ-ACC-011 AC1: support shows the configured address as a mail link, or says none is set", async () => {
    const configured = await checkAccessibility(page(<SupportView email="support@example.com" />));
    expect(configured.violations).toEqual([]);
    expect(
      configured.document.querySelector('main a[href="mailto:support@example.com"]'),
    ).not.toBeNull();
    expect(page(<SupportView email={null} />)).toContain("Support is not set up");
  });

  it("REQ-ACC-011, REQ-NFR-013: only a plain address becomes the support link", () => {
    expect(supportAddress(" help@example.com ")).toBe("help@example.com");
    for (const value of [
      undefined,
      "",
      "not an address",
      "a@b",
      "x@example.com?subject=hi",
      'x"@example.com',
      "<x@example.com>",
      "javascript:alert(1)@example.com x",
    ]) {
      expect(supportAddress(value)).toBeNull();
    }
  });
});
