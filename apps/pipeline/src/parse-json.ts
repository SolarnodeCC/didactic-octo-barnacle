import { z } from "zod";

export { describeSchemaIssues, parseJsonWith, StoredJsonError } from "@roi/models";

/** A JSON list of strings, such as `topics_json` or `affiliations_json`. */
export const StringListSchema = z.array(z.string());

/** A JSON list of numbers, such as `quote_positions_json`. */
export const NumberListSchema = z.array(z.number());

/** A JSON object of numbers by name, such as a score model's weights or currency rates. */
export const NumberRecordSchema = z.record(z.string(), z.number());
