import { describe, expect, it } from "vitest";

import { createRun, emptyCounts, getRun } from "./run-repo.js";
import { createTestDatabase } from "../local/sqlite-d1.js";
import { StoredJsonError } from "../parse-json.js";

const RUN = {
  Id: "run_1",
  Source: "openalex" as const,
  StartedAt: "2026-12-04T06:00:00.000Z",
  WindowFrom: "2026-12-03",
  WindowEnd: "2026-12-04",
};

describe("REQ-NFR-021: an ingestion run is read back through its schemas (AC15)", () => {
  it("REQ-NFR-021: a stored run reads back with its counts and failures", async () => {
    const { Db } = createTestDatabase();
    await createRun(Db, RUN);
    const run = await getRun(Db, RUN.Id);
    expect(run?.Counts).toEqual(emptyCounts());
    expect(run?.Failures).toEqual([]);
  });

  it("REQ-NFR-021: a run whose counts do not match the schema fails and names the column", async () => {
    const { Db, Raw } = createTestDatabase();
    await createRun(Db, RUN);
    Raw.prepare("UPDATE ingestion_run SET counts_json = ? WHERE id = ?").run(
      JSON.stringify({ ...emptyCounts(), Fetched: "private value" }),
      RUN.Id,
    );
    const read = getRun(Db, RUN.Id);
    await expect(read).rejects.toThrow(StoredJsonError);
    await expect(read).rejects.toThrow(
      "ingestion_run.counts_json does not match its schema (Fetched: invalid_type)",
    );
  });

  it("REQ-NFR-021: a failure without a reason fails the read", async () => {
    const { Db, Raw } = createTestDatabase();
    await createRun(Db, RUN);
    Raw.prepare("UPDATE ingestion_run SET failures_json = ? WHERE id = ?").run(
      JSON.stringify([{ SourceId: null, Reason: "" }]),
      RUN.Id,
    );
    await expect(getRun(Db, RUN.Id)).rejects.toThrow(
      "ingestion_run.failures_json does not match its schema (0.Reason: too_small)",
    );
  });
});
