import { IngestionRunCountsSchema } from "@roi/models";
import { describe, expect, it } from "vitest";

import {
  NumberRecordSchema,
  parseJsonWith,
  StoredJsonError,
  StringListSchema,
} from "./parse-json.js";

describe("REQ-NFR-021: stored JSON is parsed with a schema (AC15)", () => {
  it("REQ-NFR-021: returns the parsed value when the text matches the schema", () => {
    expect(
      parseJsonWith(StringListSchema, '["cs.AI","Robotics"]', "publication.topics_json"),
    ).toEqual(["cs.AI", "Robotics"]);
    expect(
      parseJsonWith(NumberRecordSchema, '{"EUR":1,"USD":0.92}', "score_model.currency_rates_json"),
    ).toEqual({
      EUR: 1,
      USD: 0.92,
    });
  });

  it("REQ-NFR-021: a wrong shape names the source and field path, never the value", () => {
    const storedText = "private-reason-text";
    const read = () =>
      parseJsonWith(
        IngestionRunCountsSchema,
        JSON.stringify({
          Fetched: storedText,
          Created: 0,
          Updated: 0,
          Skipped: 0,
          Failed: 0,
          DeadLettered: 0,
        }),
        "ingestion_run.counts_json",
      );
    expect(read).toThrow(StoredJsonError);
    expect(read).toThrow(
      "ingestion_run.counts_json does not match its schema (Fetched: invalid_type)",
    );
    expect(() => read()).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(storedText) }),
    );
  });

  it("REQ-NFR-021: text that is not JSON names the source only", () => {
    expect(() =>
      parseJsonWith(StringListSchema, "{not json", "authorship.affiliations_json"),
    ).toThrow(new StoredJsonError("authorship.affiliations_json is not valid JSON"));
  });

  it("REQ-NFR-021: a list of strings refuses other items", () => {
    expect(() => parseJsonWith(StringListSchema, '["a",1]', "publication.topics_json")).toThrow(
      "publication.topics_json does not match its schema (1: invalid_type)",
    );
  });
});
