import { type AlertType, type RunReport } from "@roi/models";

/**
 * Alerts only the pipeline knows: Access stops the availability probe (ADR 0199), and the owner
 * found the same error several times (ADR 0210).
 */
export type PipelineAlertType = "availability-unmeasured" | "quality-pattern";

/**
 * What the pipeline reports when something needs a person (REQ-NFR-019). Every field is
 * written by our own code: IDs, counts, and fixed sentences, never publication text,
 * prompts, user data, or credentials (AC4).
 */
export type AlertEvent = {
  Type: AlertType | PipelineAlertType;
  /** Source name or message type; with the type and environment it forms the dedupe key. */
  Source: string;
  RunId?: string;
  MessageId?: string;
  Summary: string;
  Report?: RunReport;
  /** Links to our own review tool, listed below the summary (REQ-REV-015). */
  Links?: string[];
  /**
   * Days in which a key that already has an alert is not reported again, not even as a comment:
   * for a signal that stays true for a while after its cause (ADR 0206). Absent repeats as usual.
   */
  QuietDays?: number;
};

/** Delivers an alert; it never throws, so a broken channel cannot stop the pipeline. */
export type AlertSink = (event: AlertEvent) => Promise<void>;
