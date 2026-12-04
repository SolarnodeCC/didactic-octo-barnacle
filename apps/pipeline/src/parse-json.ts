import { z } from "zod";

/**
 * Where a schema failed, by field path and rule only: the values can be untrusted content
 * and stay out of reports and logs (REQ-NFR-021 AC14).
 */
export function describeSchemaIssues(error: z.ZodError, limit = 3): string {
  return error.issues
    .slice(0, limit)
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.code}`)
    .join("; ");
}

/** JSON text read back from a column, a file, or a child process that has the wrong shape. */
export class StoredJsonError extends Error {
  override readonly name = "StoredJsonError";
}

/**
 * Parses JSON text the pipeline reads back, such as a D1 column, a report file, or a child
 * process's output, with a schema before any code reads it (REQ-NFR-021 AC15). `source`
 * names where the text came from, for example `ingestion_run.counts_json`; the error names
 * the source and the field path, never the value.
 */
export function parseJsonWith<Schema extends z.ZodType>(
  schema: Schema,
  text: string,
  source: string,
): z.output<Schema> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new StoredJsonError(`${source} is not valid JSON`);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new StoredJsonError(
      `${source} does not match its schema (${describeSchemaIssues(parsed.error)})`,
    );
  }
  return parsed.data;
}

/** A JSON list of strings, such as `topics_json` or `affiliations_json`. */
export const StringListSchema = z.array(z.string());

/** A JSON list of numbers, such as `quote_positions_json`. */
export const NumberListSchema = z.array(z.number());

/** A JSON object of numbers by name, such as a score model's weights or currency rates. */
export const NumberRecordSchema = z.record(z.string(), z.number());
