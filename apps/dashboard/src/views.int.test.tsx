import { type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ExternalLink, ScoreBadge, SourceText } from "./components/primitives";
import { HomeView } from "./components/home-view";
import { CreateAccountView, ErrorView, NotFoundView, SignInView } from "./components/views";
import { type SignedInUser } from "./lib/me";
import { checkAccessibility } from "./test/axe";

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

/** A whole page as the root layout renders it. */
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

const HOSTILE = [
  `<script>window.__hit = 1</script>`,
  `<img src=x onerror="window.__hit = 1">`,
  `javascript:window.__hit=1`,
  `"><svg onload=alert(1)>`,
  "x".repeat(5000),
];

function user(name: string): SignedInUser {
  return {
    Kind: "user",
    OrganizationId: "org_1",
    User: {
      Id: "usr_1",
      Email: "ada@example.com",
      Name: name,
      Role: "admin",
      Status: "active",
      CreatedAt: "2026-12-14T00:00:00.000Z",
    },
  };
}

const VIEWS: [string, ReactElement][] = [
  ["home", <HomeView key="home" me={user("Ada Lovelace")} result={EMPTY_HOME} />],
  ["sign-in", <SignInView key="sign-in" next="/opportunities" expired={false} />],
  ["sign-in after an ended session", <SignInView key="expired" next={null} expired />],
  [
    "create account",
    <CreateAccountView key="create" email="ada@example.com" termsVersion="terms-1" />,
  ],
  ["not found", <NotFoundView key="not-found" />],
  ["error", <ErrorView key="error" reference="ref_123" />],
];

describe("REQ-DASH-006, REQ-NFR-013: dashboard views", () => {
  it.each(VIEWS)(
    "REQ-DASH-006 AC1: the %s page has no WCAG 2.2 A or AA violation",
    async (_name, view) => {
      const { violations } = await checkAccessibility(page(view));
      expect(violations).toEqual([]);
    },
  );

  it.each(HOSTILE)("REQ-NFR-013 AC4: a hostile user name stays text: %j", async (name) => {
    const html = page(<HomeView me={user(name)} result={EMPTY_HOME} />);
    const { document, violations } = await checkAccessibility(html);
    expect(violations).toEqual([]);
    expect(document.querySelectorAll("script, img, svg, iframe")).toHaveLength(0);
    expect(document.body.textContent).toContain(name);
  });

  it.each(HOSTILE)("REQ-NFR-013 AC1, AC4: source text stays text: %j", async (text) => {
    const { document } = await checkAccessibility(
      page(
        <main>
          <SourceText text={text} element="p" />
          <ExternalLink url={text} />
        </main>,
      ),
    );
    expect(document.querySelectorAll("script, img, svg, iframe, a")).toHaveLength(0);
    expect(document.querySelector("p")?.textContent).toBe(text);
    expect(document.querySelector("p")?.className).toContain("break-anywhere");
  });

  it("REQ-NFR-013 AC2: an https URL becomes a link that opens without the opener", async () => {
    const { document, violations } = await checkAccessibility(
      page(
        <main>
          <ExternalLink url="https://example.com/paper" label="The paper" />
        </main>,
      ),
    );
    expect(violations).toEqual([]);
    const link = document.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.com/paper");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(link?.getAttribute("target")).toBe("_blank");
  });

  it("REQ-DASH-006 AC2: every score band shows its label as text", async () => {
    const { document } = await checkAccessibility(
      page(
        <main>
          <ScoreBadge band="Low" />
          <ScoreBadge band="Medium" />
          <ScoreBadge band="High" score={72} />
          <ScoreBadge band="Exceptional" />
        </main>,
      ),
    );
    expect(document.body.textContent).toBe("LowMedium72HighExceptional");
  });

  it("REQ-DASH-014 AC1, AC3: system pages show no stack trace and the reference", () => {
    const notFound = page(<NotFoundView />);
    expect(notFound).toContain("does not exist, or you do not have access to it");
    const error = page(<ErrorView reference="ref_123" />);
    expect(error).toContain("ref_123");
    expect(error).not.toMatch(/at \w+ \(|Error:|stack/iu);
  });
});
