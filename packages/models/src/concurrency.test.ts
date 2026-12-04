import { describe, expect, it } from "vitest";

import { callModel, type CallModelDeps, type ModelUsageStore } from "./call-model.js";
import { type ModelCallLimiter } from "./concurrency.js";
import { FakeWorkersAi, type FakeReply } from "./fake-workers-ai.js";
import { ModelCallRecordSchema, type ModelCallRecord } from "./model-call.js";
import { type PriceTable } from "./price-table.js";
import { TriageModelOutputSchema } from "./triage.js";

const MODEL = "@cf/zai-org/glm-4.7-flash";

const prices: PriceTable = {
  Version: "2026-11-06",
  Source: "https://developers.cloudflare.com/workers-ai/platform/pricing/",
  UsdPerEur: 1.1165,
  ExchangeRateDate: "2026-11-06",
  Models: { [MODEL]: { InputUsdPerMillionTokens: 0.06, OutputUsdPerMillionTokens: 0.4 } },
};

const triage = {
  Signals: {
    NamedParty: true,
    StatedHarm: true,
    Trigger: false,
    ExistingAlternative: false,
    Adoptable: true,
  },
  Notes: null,
};

class MemoryUsage implements ModelUsageStore {
  readonly Records: ModelCallRecord[] = [];
  budgetAllows(): Promise<boolean> {
    return Promise.resolve(true);
  }
  record(record: ModelCallRecord): Promise<void> {
    this.Records.push(ModelCallRecordSchema.parse(record));
    return Promise.resolve();
  }
}

/** A limiter that hands out slots with a fixed wait and counts its releases. */
class CountingLimiter implements ModelCallLimiter {
  Acquired = 0;
  Released = 0;
  constructor(readonly WaitMs: number) {}
  acquire() {
    this.Acquired += 1;
    return Promise.resolve({
      WaitMs: this.WaitMs,
      Concurrency: this.Acquired - this.Released,
      release: () => {
        this.Released += 1;
        return Promise.resolve();
      },
    });
  }
}

function setup(replies: FakeReply[], limiter?: ModelCallLimiter) {
  const usage = new MemoryUsage();
  const deps: CallModelDeps = {
    Ai: new FakeWorkersAi(replies),
    GatewayId: "roi-local",
    Usage: usage,
    Prices: prices,
    MaxAttempts: 3,
    NewId: () => `mc_${usage.Records.length + 1}`,
    Now: () => new Date("2026-12-04T12:00:00Z"),
    Sleep: () => Promise.resolve(),
    ...(limiter ? { Limiter: limiter } : {}),
  };
  return { usage, deps };
}

const request = {
  RunKind: "pipeline" as const,
  RunId: "pr_1",
  StepName: "relevance",
  Agent: "relevance",
  PublicationId: "pub_1",
  CandidateId: "cand_1",
  Config: { Model: MODEL, PromptVersion: "triage@2", OutputMode: "json-schema" as const },
  Prompt: { System: "s", User: "u" },
  Contract: TriageModelOutputSchema,
};

describe("REQ-AGENT-012: model calls take a slot of the global limit", () => {
  it("REQ-AGENT-012: AC2 waiting for a slot is not an attempt and is recorded apart from latency", async () => {
    const limiter = new CountingLimiter(1500);
    const { usage, deps } = setup([{ Kind: "output", Output: triage }], limiter);
    const result = await callModel(deps, request);

    expect(result).toMatchObject({ Ok: true, Attempts: 1 });
    expect(limiter.Released).toBe(1);
    expect(usage.Records[0]).toMatchObject({ WaitMs: 1500, Concurrency: 1 });
    expect(usage.Records[0]?.LatencyMs).toBeLessThan(1500);
  });

  it("REQ-AGENT-012: AC3 each retry takes and releases its own slot, also after a provider error", async () => {
    const limiter = new CountingLimiter(0);
    const { usage, deps } = setup(
      [
        { Kind: "error", Status: 429, RetryAfterSeconds: 1 },
        { Kind: "output", Output: { nope: true } },
        { Kind: "output", Output: triage },
      ],
      limiter,
    );
    const result = await callModel(deps, request);

    expect(result).toMatchObject({ Ok: true, Attempts: 3 });
    expect(limiter.Acquired).toBe(3);
    expect(limiter.Released).toBe(3);
    expect(usage.Records.map((record) => record.Outcome)).toEqual([
      "provider-error",
      "invalid-output",
      "ok",
    ]);
  });

  it("REQ-AGENT-012: without a limiter the record has no wait and no concurrency", async () => {
    const { usage, deps } = setup([{ Kind: "output", Output: triage }]);
    await callModel(deps, request);
    expect(usage.Records[0]).toMatchObject({ WaitMs: 0, Concurrency: null });
  });

  it("REQ-AGENT-012: a failed release does not fail the call", async () => {
    const limiter: ModelCallLimiter = {
      acquire: () =>
        Promise.resolve({
          WaitMs: 0,
          Concurrency: 1,
          release: () => Promise.reject(new Error("the limiter is unreachable")),
        }),
    };
    const { deps } = setup([{ Kind: "output", Output: triage }], limiter);
    expect(await callModel(deps, request)).toMatchObject({ Ok: true });
  });
});
