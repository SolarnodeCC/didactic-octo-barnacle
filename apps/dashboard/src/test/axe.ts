import axe from "axe-core";

/** One rule failure of the automated accessibility check. */
export type Violation = { id: string; impact: string | null; targets: string[] };

/** The WCAG 2.2 level A and AA rules (REQ-DASH-006 AC1). */
export const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

/**
 * Runs axe-core on a whole page in the jsdom environment of the integration tests: the page is
 * parsed with `DOMParser` and takes the place of the test document. Rules that need a layout
 * engine, such as color contrast, come back as incomplete here; the end-to-end check in a
 * browser covers them.
 */
export async function checkAccessibility(
  html: string,
): Promise<{ document: Document; violations: Violation[] }> {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  document.replaceChild(
    document.importNode(parsed.documentElement, true),
    document.documentElement,
  );
  const results = await axe.run(document, { runOnly: { type: "tag", values: WCAG_22_AA } });
  return {
    document,
    violations: results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact ?? null,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    })),
  };
}
