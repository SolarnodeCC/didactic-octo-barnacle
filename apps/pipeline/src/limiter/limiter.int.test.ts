import { callModel, type CallModelDeps, type WorkersAiBinding } from "@roi/models";
import { TRIAGE_CONTRACT } from "@roi/prompts";
import { describe, expect, it } from "vitest";

import { createLimiter, WORKERS_AI_LIMIT_KEY } from "./limiter.js";
import { ModelLimiter } from "./limiter-object.js";
import { DEFAULT_PROCESSING_CONFIG } from "../processing-config.js";
import { PRICE_TABLE } from "../prices.js";
import { createModelUsageStore } from "../store/model-usage.js";
import { fakeDurableObjectState } from "../test/fake-durable-object.js";
import { createTestDatabase } from "../test/sqlite-d1.js";

const MODEL = DEFAULT_PROCESSING_CONFIG.TriageModel.Model;
const OUTPUT = {
  Signals: {
    NamedParty: true,
    StatedHarm: true,
    Trigger: false,
    ExistingAlternative: false,
    Adoptable: true,
  },
  Notes: null,
};

const tick = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A stubbed gateway that records how many calls are in flight at once. */
class ConcurrencyRecordingAi implements WorkersAiBinding {
  InFlight = 0;
  Peak = 0;
  Calls = 0;
  aiGatewayLogId: string | null = null;

  async run(): Promise<unknown> {
    this.Calls += 1;
    this.InFlight += 1;
    this.Peak = Math.max(this.Peak, this.InFlight);
    await tick(5);
    this.InFlight -= 1;
    return { response: OUTPUT, usage: { prompt_tokens: 100, completion_tokens: 20 } };
  }
}

describe("REQ-AGENT-012: the global limit holds across concurrent runs", () => {
  it("REQ-AGENT-012: AC1 calls from many runs never exceed the maximum, and each one completes", async () => {
    const database = createTestDatabase();
    const ai = new ConcurrencyRecordingAi();
    // Every caller reaches the same object, as every Worker instance reaches `getByName(key)`.
    const object = new ModelLimiter(fakeDurableObjectState(), {});
    const deps = (): CallModelDeps => ({
      Ai: ai,
      GatewayId: "roi-test",
      Usage: createModelUsageStore(database.Db, { Limit: { Amount: 10, Currency: "EUR" } }),
      Prices: PRICE_TABLE,
      MaxAttempts: 3,
      NewId: () => crypto.randomUUID(),
      Now: () => new Date("2026-12-04T10:00:00.000Z"),
      Sleep: tick,
      Limiter: createLimiter({
        Handle: object,
        Key: WORKERS_AI_LIMIT_KEY,
        Max: 3,
        LeaseMs: 60_000,
        Sleep: tick,
        Now: () => Date.now(),
      }),
    });

    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        callModel(deps(), {
          RunKind: "pipeline",
          RunId: `pr_${i}`,
          StepName: "relevance",
          Agent: "relevance",
          PublicationId: null,
          CandidateId: null,
          Config: { Model: MODEL, PromptVersion: "triage@2", OutputMode: "json-schema" },
          Prompt: { System: "s", User: "u" },
          Contract: TRIAGE_CONTRACT,
        }),
      ),
    );

    // AC1: never above the maximum; AC2: nothing dropped, and waiting used no attempt.
    expect(ai.Peak).toBe(3);
    expect(ai.Calls).toBe(12);
    expect(results.every((result) => result.Ok && result.Attempts === 1)).toBe(true);
    const rows = database.Raw.prepare(
      "SELECT wait_ms, concurrency FROM model_call ORDER BY concurrency",
    ).all() as Array<{ wait_ms: number; concurrency: number }>;
    expect(rows).toHaveLength(12);
    expect(Math.max(...rows.map((row) => row.concurrency))).toBe(3);
    // AC4: the calls beyond the first three waited, and the wait is recorded.
    expect(rows.filter((row) => row.wait_ms > 0).length).toBeGreaterThanOrEqual(9);
  });
});
