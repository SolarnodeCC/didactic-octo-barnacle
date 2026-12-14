import axeSource from "axe-core";
import { JSDOM } from "jsdom";

/** One rule failure of the automated accessibility check. */
export type Violation = { id: string; impact: string | null; targets: string[] };

type AxeRun = (
  context: Element,
  options: { runOnly: { type: "tag"; values: string[] } },
) => Promise<{
  violations: { id: string; impact?: string | null; nodes: { target: unknown[] }[] }[];
}>;

function hasRun(value: unknown): value is { run: AxeRun } {
  return (
    typeof value === "object" && value !== null && "run" in value && typeof value.run === "function"
  );
}

/** The WCAG 2.2 level A and AA rules (REQ-DASH-006 AC1). */
export const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

/**
 * Runs axe-core on a document in jsdom. Rules that need a layout engine, such as color
 * contrast, come back as incomplete here; the end-to-end check in a browser covers them.
 */
export async function checkAccessibility(
  html: string,
): Promise<{ document: Document; violations: Violation[] }> {
  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true });
  dom.window.eval(axeSource.source);
  const axe: unknown = Reflect.get(dom.window, "axe");
  if (!hasRun(axe)) throw new Error("axe-core did not load");
  const results = await axe.run(dom.window.document.documentElement, {
    runOnly: { type: "tag", values: WCAG_22_AA },
  });
  return {
    document: dom.window.document,
    violations: results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact ?? null,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    })),
  };
}
