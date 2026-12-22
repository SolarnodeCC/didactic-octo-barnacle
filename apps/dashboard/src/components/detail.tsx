import {
  type AgentOutputView,
  CompetitionOutputSchema,
  type Evidence,
  EvidenceSchema,
  type MarketFigure,
  MarketAnalysisOutputSchema,
  type Money,
  type OpportunityDetailView,
  StartupGeneratorOutputSchema,
} from "@roi/models";
import { type ReactNode } from "react";
import { DecisionForm, RerunForm, ScoreReviewForm, VisibilityForm } from "./decision-forms";
import {
  CATEGORY_KEYS,
  CATEGORY_LABEL,
  DECISION_LABEL,
  EVIDENCE_ELEMENTS,
  EVIDENCE_ELEMENT_LABEL,
  EVIDENCE_LEVEL_LABEL,
  INPUT_MODE_LABEL,
  REVIEW_LABEL,
  formatDate,
  formatDateTime,
} from "../lib/labels";
import { publicationSource } from "../lib/source-link";
import { ExternalLink, ScoreBadge, SourceText } from "./primitives";

/**
 * The opportunity detail (REQ-DASH-001, screens.md). Every value that a model or a source wrote
 * renders as text, and a URL becomes a link only when it is https (REQ-NFR-013).
 */

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3 rounded border border-line bg-white p-5">
      <h2 id={id} className="font-display text-xl">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Label({ children }: { children: ReactNode }) {
  return (
    <span className="inline-block rounded border border-line px-2 py-0.5 text-sm text-muted">
      {children}
    </span>
  );
}

function outputOf(detail: OpportunityDetailView, step: AgentOutputView["Step"]): unknown {
  return detail.AgentOutputs.find((output) => output.Step === step)?.Output;
}

function money(value: Money): string {
  return `${value.Currency} ${new Intl.NumberFormat("en-GB", { notation: "compact" }).format(value.Amount)}`;
}

function Figure({ name, figure }: { name: string; figure: MarketFigure }) {
  return (
    <div>
      <dt className="font-semibold">{name}</dt>
      <dd>
        {money(figure.Low)} to {money(figure.High)} ({figure.Year},{" "}
        <SourceText text={figure.Geography} />){" "}
        {figure.Basis === "estimated" ? <Label>Estimate</Label> : <Label>Sourced</Label>}
      </dd>
    </div>
  );
}

/** A value of the explanation as text: a string as it is, anything else as compact JSON. */
function asText(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? "—";
}

const EVIDENCE_KIND_LABEL: Readonly<Record<Evidence["Kind"], string>> = {
  "publication-quote": "Quote from the publication",
  "related-publication": "Related publication",
  "external-url": "Web page",
  "none-found": "No evidence found",
};

/** The evidence behind a value: the quote, the link, or the note why there is none. */
function EvidenceList({ items }: { items: unknown[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-1 space-y-1 border-l-2 border-line pl-3 text-muted">
      {items.map((item, index) => {
        const evidence = EvidenceSchema.safeParse(item);
        if (!evidence.success) return <li key={index}>This evidence item cannot be shown.</li>;
        const { Kind, Quote, PublicationId, Url, Note } = evidence.data;
        return (
          <li key={index}>
            {EVIDENCE_KIND_LABEL[Kind]}
            {Quote === null ? null : (
              <>
                : <q className="break-anywhere">{Quote}</q>
              </>
            )}
            {Kind === "related-publication" && PublicationId !== null ? (
              <>
                : <SourceText text={PublicationId} />
              </>
            ) : null}
            {Url === null ? null : (
              <>
                : <ExternalLink url={Url} />
              </>
            )}
            {Note === null ? null : (
              <>
                : <SourceText text={Note} />
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function OpportunityDetailBody({
  detail,
  canAct,
  canAdminister = false,
}: {
  detail: OpportunityDetailView;
  canAct: boolean;
  /** Admins hide and unhide (REQ-ADM-001); only they ever read a hidden opportunity. */
  canAdminister?: boolean;
}) {
  const concept = StartupGeneratorOutputSchema.safeParse(outputOf(detail, "startup_generator"));
  const market = MarketAnalysisOutputSchema.safeParse(outputOf(detail, "market_analysis"));
  const competition = CompetitionOutputSchema.safeParse(outputOf(detail, "competition"));
  const score = detail.Score;
  const incomplete = detail.PipelineStatus !== "complete";

  const hidden = detail.Hidden;
  return (
    <div className="space-y-6">
      {hidden === null ? null : (
        <div role="status" className="rounded border-2 border-ink bg-white p-4">
          <p className="font-semibold">Hidden: no other user sees this opportunity.</p>
          {hidden.Cause === "retracted" ? (
            <p>Its publication was retracted, so it stays hidden.</p>
          ) : (
            <p>
              Hidden by {hidden.User?.Name ?? "a deleted user"}
              {hidden.HiddenAt === null ? "" : ` on ${formatDateTime(hidden.HiddenAt)}`}
              {hidden.Reason === null ? "." : ": "}
              {hidden.Reason === null ? null : <SourceText text={hidden.Reason} />}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3" aria-label="Score">
        {score === null ? (
          <Label>Not scored</Label>
        ) : (
          <>
            <ScoreBadge band={score.Band} score={score.OpportunityScore} />
            {score.Labels.includes("estimate-based") ? <Label>Estimate-based</Label> : null}
            <span className="text-sm text-muted">Score model {score.ModelVersion}</span>
          </>
        )}
        {incomplete ? <Label>Incomplete: not ranked</Label> : <Label>Evidence-backed</Label>}
        {!incomplete && detail.Review.State === "confirmed" ? <Label>Validated</Label> : null}
        {detail.Readiness === null ? null : <Label>Readiness: {detail.Readiness.Label}</Label>}
        <Label>{INPUT_MODE_LABEL[detail.Publication.InputMode]}</Label>
      </div>

      <Section id="finding" title="Research finding">
        <SourceText text={detail.Candidate.Finding} element="p" />
        <blockquote className="border-l-4 border-line pl-4 text-muted">
          <SourceText text={detail.Candidate.EvidenceQuote} element="p" />
        </blockquote>
        <p>
          <span className="font-semibold">Customer:</span>{" "}
          <SourceText text={detail.Candidate.Customer} />
        </p>
      </Section>

      {score === null ? null : (
        <Section id="categories" title="Score categories">
          <div className="overflow-x-auto" role="region" aria-label="Category table" tabIndex={0}>
            <table className="w-full border-collapse text-left">
              <caption className="sr-only">The five categories and how each was derived</caption>
              <thead className="border-b border-line text-sm text-muted">
                <tr>
                  <th scope="col" className="py-2 pr-3">
                    Category
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Value
                  </th>
                  <th scope="col" className="py-2">
                    Derived from
                  </th>
                </tr>
              </thead>
              <tbody>
                {CATEGORY_KEYS.map((key) => {
                  const explained = detail.Explanation?.[key];
                  return (
                    <tr key={key} className="border-b border-line align-top last:border-b-0">
                      <th scope="row" className="py-2 pr-3 font-semibold">
                        {CATEGORY_LABEL[key]}
                      </th>
                      <td className="py-2 pr-3">{score.Categories[key]}</td>
                      <td className="py-2 text-sm">
                        {explained === undefined ? (
                          "No explanation stored"
                        ) : (
                          <ul className="space-y-1">
                            {explained.Fields.map((field) => (
                              <li key={`${field.Step}.${field.Field}`}>
                                <span className="font-semibold">
                                  {field.Step}.{field.Field}
                                </span>
                                : <SourceText text={asText(field.Value)} /> ({field.Evidence.length}{" "}
                                evidence {field.Evidence.length === 1 ? "item" : "items"})
                                <EvidenceList items={field.Evidence} />
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {detail.Readiness === null && !concept.success ? null : (
        <Section id="evidence" title="Evidence and validation brief">
          {detail.Readiness === null ? null : (
            <p>
              Readiness: <span className="font-semibold">{detail.Readiness.Label}</span>. The
              readiness label is not the score and does not rank: it says how far problem, customer,
              market, and reason to win are backed by evidence. Why now shows as its own level.
            </p>
          )}
          <div className="overflow-x-auto" role="region" aria-label="Evidence table" tabIndex={0}>
            <table className="w-full border-collapse text-left">
              <caption className="sr-only">
                The evidence level, kill question, and stop criterion of each element
              </caption>
              <thead className="border-b border-line text-sm text-muted">
                <tr>
                  <th scope="col" className="py-2 pr-3">
                    Element
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Evidence level
                  </th>
                  <th scope="col" className="py-2 pr-3">
                    Kill question
                  </th>
                  <th scope="col" className="py-2">
                    Stop criterion
                  </th>
                </tr>
              </thead>
              <tbody>
                {EVIDENCE_ELEMENTS.map((element) => {
                  const level = detail.Readiness?.Levels[element];
                  const brief = concept.success ? concept.data.ValidationBrief[element] : undefined;
                  return (
                    <tr key={element} className="border-b border-line align-top last:border-b-0">
                      <th scope="row" className="py-2 pr-3 font-semibold">
                        {EVIDENCE_ELEMENT_LABEL[element]}
                      </th>
                      <td className="py-2 pr-3">
                        {level === undefined
                          ? "Not derived"
                          : `${level} ${EVIDENCE_LEVEL_LABEL[level]}`}
                      </td>
                      <td className="py-2 pr-3 text-sm">
                        {brief === undefined ? "None" : <SourceText text={brief.KillQuestion} />}
                      </td>
                      <td className="py-2 text-sm">
                        {brief === undefined ? "None" : <SourceText text={brief.StopCriterion} />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {concept.success ? (
            <p className="text-sm text-muted">
              The kill questions and stop criteria are generated text with no evidence. They guide
              the review and are not scored.
            </p>
          ) : null}
        </Section>
      )}

      {concept.success ? (
        <Section id="concept" title="Startup concept">
          <p>
            <SourceText text={concept.data.ValueProposition} />
          </p>
          <dl className="grid gap-3 md:grid-cols-2">
            <div>
              <dt className="font-semibold">Target customer</dt>
              <dd>
                <SourceText text={concept.data.TargetCustomer} />
              </dd>
            </div>
            <div>
              <dt className="font-semibold">Business model and pricing</dt>
              <dd>
                {concept.data.BusinessModel}, {money(concept.data.Pricing.Price)}{" "}
                <SourceText text={concept.data.Pricing.Unit} /> ({concept.data.Pricing.Model})
              </dd>
            </div>
          </dl>
          <h3 className="font-semibold">Next steps</h3>
          <ol className="list-decimal space-y-1 pl-6">
            {concept.data.NextSteps.map((step, index) => (
              <li key={index}>
                <SourceText text={step} />
              </li>
            ))}
          </ol>
          <h3 className="font-semibold">Business case</h3>
          <SourceText text={concept.data.BusinessCase.Summary} element="p" />
        </Section>
      ) : null}

      {market.success ? (
        <Section id="market" title="Market">
          <dl className="grid gap-3 md:grid-cols-2">
            <Figure name="Total addressable market" figure={market.data.TAM} />
            <Figure name="Serviceable addressable market" figure={market.data.SAM} />
          </dl>
        </Section>
      ) : null}

      {competition.success ? (
        <Section id="competition" title="Competition">
          <SourceText text={competition.data.Gap} element="p" />
          {competition.data.Competitors.length === 0 ? (
            <p className="text-muted">No competitors found.</p>
          ) : (
            <ul className="space-y-2">
              {competition.data.Competitors.map((competitor, index) => (
                <li key={index}>
                  {competitor.Url === null || competitor.Url === undefined ? (
                    <SourceText text={competitor.Name} />
                  ) : (
                    <ExternalLink url={competitor.Url} label={competitor.Name} />
                  )}{" "}
                  <Label>{competitor.Kind}</Label>{" "}
                  {competitor.Verified ? null : <Label>Not verified</Label>}
                  <SourceText text={competitor.Description} element="p" />
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}

      <Section id="source" title="Source publication">
        <p className="break-anywhere">
          <SourceText text={detail.Publication.Title} />
        </p>
        <p className="text-sm text-muted">
          Published {formatDate(detail.Publication.PublishedAt)} ·{" "}
          {INPUT_MODE_LABEL[detail.Publication.InputMode]}
        </p>
        {(() => {
          const source = publicationSource(detail.Publication);
          return source === null ? null : (
            <p>
              <ExternalLink url={source.Url} label={source.Label} />
            </p>
          );
        })()}
      </Section>

      <Section id="review" title="Score review">
        <p>State: {REVIEW_LABEL[detail.Review.State]}</p>
        {canAct && detail.ScoreId !== null ? (
          <ScoreReviewForm opportunityId={detail.Id} scoreId={detail.ScoreId} />
        ) : null}
        <History
          entries={detail.Review.History.map((entry) => ({
            Id: entry.Id,
            What: `${REVIEW_LABEL[entry.State]} (score model ${entry.ScoreModelVersion})`,
            Note: entry.Reason,
            Who: entry.User?.Name ?? null,
            When: entry.CreatedAt,
          }))}
        />
      </Section>

      <Section id="decision" title="Decision">
        <p>Status: {DECISION_LABEL[detail.Decision.Status]}</p>
        {canAct ? <DecisionForm opportunityId={detail.Id} /> : null}
        <History
          entries={detail.Decision.History.map((entry) => ({
            Id: entry.Id,
            What: DECISION_LABEL[entry.Status],
            Note: entry.Note,
            Who: entry.User?.Name ?? null,
            When: entry.CreatedAt,
          }))}
        />
      </Section>

      {canAdminister && hidden?.Cause !== "retracted" ? (
        <Section id="administration" title="Administration">
          <VisibilityForm opportunityId={detail.Id} hidden={hidden !== null} />
          {hidden === null ? (
            <div className="mt-6 border-t border-line pt-4">
              <h3 className="mb-2 font-semibold">Run the pipeline again</h3>
              <RerunForm
                candidateId={detail.Candidate.Id}
                complete={detail.PipelineStatus === "complete"}
              />
            </div>
          ) : null}
        </Section>
      ) : null}

      <Section id="agents" title="Agent outputs">
        {detail.AgentOutputs.map((output) => (
          <details key={output.Step} className="rounded border border-line p-3">
            <summary className="cursor-pointer font-semibold">
              {output.Step} · {output.Agent} · {output.Model} · prompt {output.PromptVersion}
            </summary>
            <pre className="break-anywhere mt-2 text-sm whitespace-pre-wrap">
              {JSON.stringify(output.Output, null, 2)}
            </pre>
            <p className="mt-2 text-sm text-muted">
              {output.Evidence.length} evidence {output.Evidence.length === 1 ? "item" : "items"}
            </p>
          </details>
        ))}
      </Section>
    </div>
  );
}

type HistoryEntry = {
  Id: string;
  What: string;
  Note: string | null;
  Who: string | null;
  When: string;
};

function History({ entries }: { entries: HistoryEntry[] }) {
  if (entries.length === 0) return <p className="text-muted">Nothing recorded yet.</p>;
  return (
    <ol className="space-y-2">
      {entries.map((entry) => (
        <li key={entry.Id} className="text-sm">
          <span className="font-semibold">{entry.What}</span> · {formatDate(entry.When)} ·{" "}
          <span className="break-anywhere">{entry.Who ?? "Deleted user"}</span>
          {entry.Note === null ? null : <SourceText text={entry.Note} element="p" />}
        </li>
      ))}
    </ol>
  );
}
