import { type ScoreBand } from "@roi/models";
import { type ReactNode } from "react";
import { EXTERNAL_LINK_REL, safeHttpsUrl } from "../lib/safe";

/** The design system primitives of ADR 0024 that the foundation needs. */

export function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-labelledby="page-title" className="mx-auto w-full max-w-5xl px-6 py-8">
      <h1 id="page-title" className="font-display text-3xl text-ink">
        {title}
      </h1>
      <div className="mt-6 space-y-4">{children}</div>
    </section>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded border border-line bg-white p-6">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      {children === undefined ? null : <div className="mt-2 text-muted">{children}</div>}
    </div>
  );
}

export function ErrorState({
  title,
  reference,
  children,
}: {
  title: string;
  reference?: string | null;
  children?: ReactNode;
}) {
  return (
    <div role="alert" className="rounded border border-line bg-white p-6">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      {children === undefined ? null : <div className="mt-2 text-muted">{children}</div>}
      {reference === undefined || reference === null ? null : (
        <p className="mt-4 text-sm text-muted">
          Reference: <code className="break-all">{reference}</code>
        </p>
      )}
    </div>
  );
}

const BAND_CLASS: Readonly<Record<ScoreBand, string>> = {
  Low: "border-band-low text-band-low",
  Medium: "border-band-medium text-band-medium",
  High: "border-band-high text-band-high",
  Exceptional: "border-band-exceptional text-band-exceptional",
};

/** A score band always shows its label; the color only repeats it (REQ-DASH-006 AC2). */
export function ScoreBadge({ band, score }: { band: ScoreBand; score?: number }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-sm font-semibold ${BAND_CLASS[band]}`}
    >
      {score === undefined ? null : <span>{score}</span>}
      <span>{band}</span>
    </span>
  );
}

/**
 * Text written by a model or taken from a source (REQ-NFR-013 AC1): rendered as text, and
 * wrapped anywhere so that a very long string cannot break the layout.
 */
export function SourceText({ text, element = "span" }: { text: string; element?: "span" | "p" }) {
  const Tag = element;
  return <Tag className="break-anywhere whitespace-pre-line">{text}</Tag>;
}

/**
 * A URL from a model or a source (REQ-NFR-013 AC2): a link only when it is `https`, opened in a
 * new tab without the opener or the referrer; anything else stays text.
 */
export function ExternalLink({ url, label }: { url: string; label?: string }) {
  const href = safeHttpsUrl(url);
  const text = label ?? url;
  if (href === null) return <SourceText text={text} />;
  return (
    <a
      href={href}
      target="_blank"
      rel={EXTERNAL_LINK_REL}
      className="break-anywhere text-accent underline underline-offset-2"
    >
      {text}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
