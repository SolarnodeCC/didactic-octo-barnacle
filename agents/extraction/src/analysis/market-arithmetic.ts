import { type MarketAnalysisOutput } from "@roi/models";

/**
 * Whether the TAM of a Market Analysis output follows from its own `Assumptions` (REQ-AGENT-003,
 * ADR 0213). The model states a market figure and the share it narrowed it by; this recomputes
 * their product and compares it with the high end of the TAM.
 *
 * The assumptions are free text, so this reads the common forms and is lenient: it takes the
 * largest stated figure and only the first share, and reports only a TAM that is far too high. It
 * judges a run by its share of such answers and never fails one entry.
 */
export type TamArithmetic = "consistent" | "too-high" | "unreadable";

/** A TAM above this many times its own computation is `too-high`; growth and rounding stay below. */
export const TAM_EXCESS_FACTOR = 1.6;

/** The rate the prompt gives: about 1.1 USD per EUR. */
const USD_PER_EUR = 1.1;

const UNITS: Readonly<Record<string, number>> = { t: 1e12, b: 1e9, m: 1e6 };

/** `USD 1.2-1.6bn`, `$26.8B`, `US$8b`; EUR figures are the model's own results and are not read. */
const USD_FIGURE =
  /(?:USD|US\$|\$)\s*(\d[\d.,]*)(?:\s*[-–]\s*(\d[\d.,]*))?\s*(trillion|tn|t|billion|bn|b|million|mln|mn|m)\b/giu;

/** `25-33%`, `~25%`, `25%-33%`; not a growth rate, which is dropped before the match. */
const SHARE = /(\d+(?:\.\d+)?)\s*%?(?:\s*[-–]\s*(\d+(?:\.\d+)?))?\s*%/u;

const GROWTH =
  /(?:\bCAGR\s*(?:of\s*)?~?\d[\d.]*\s*%|(?:grown|growing|grows|projected)[^.;,]*?\d[\d.]*\s*%|~?\d[\d.]*\s*%\s*(?:CAGR|growth))/giu;

const NARROWS = /\b(?:shares?|narrow(?:s|ed)?|of (?:the )?global)\b/iu;

const amount = (digits: string): number => Number(digits.replace(/,/gu, "").replace(/\.$/u, ""));

/** The part of the assumptions that is about the TAM: everything before the first word `SAM`. */
function aboutTam(assumptions: readonly string[]): string {
  return assumptions.join(" ").split(/\bSAM\b/u)[0] ?? "";
}

export function checkTamArithmetic(
  output: Pick<MarketAnalysisOutput, "TAM" | "Assumptions">,
): TamArithmetic {
  const high = output.TAM.High;
  const text = aboutTam(output.Assumptions).replace(GROWTH, " ");
  const figures = [...text.matchAll(USD_FIGURE)].map(
    ([, low = "", top, unit = ""]) =>
      amount(top ?? low) * (UNITS[unit.charAt(0).toLowerCase()] ?? 1),
  );
  const base = Math.max(...figures);
  if (high.Currency !== "EUR" || !Number.isFinite(base) || base <= 0) {
    return "unreadable";
  }
  let share = 1;
  if (NARROWS.test(text)) {
    const match = SHARE.exec(text);
    if (match === null) {
      return "unreadable"; // It says that it narrowed the figure, but not by how much.
    }
    share = Number(match[2] ?? match[1]) / 100;
  }
  return high.Amount > (base / USD_PER_EUR) * share * TAM_EXCESS_FACTOR ? "too-high" : "consistent";
}
