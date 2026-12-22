import {
  AdminRunResponseSchema,
  DsarResponseSchema,
  EraseAuthorResponseSchema,
  ReplayQueueResponseSchema,
} from "@roi/models";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createAuthorKeyHasher } from "./erase.js";
import { bench } from "../test/auth-bench.js";

const KEY = "test-erasure-key-of-at-least-32-characters";

function code(body: unknown): string {
  return z.object({ Error: z.object({ Code: z.string() }) }).parse(body).Error.Code;
}

function memoryStore() {
  const objects = new Map<string, string>();
  return {
    objects,
    get: (key: string) => {
      const value = objects.get(key);
      return Promise.resolve(value === undefined ? null : { text: () => Promise.resolve(value) });
    },
    put: (key: string, value: Uint8Array) => {
      objects.set(key, new TextDecoder().decode(value));
      return Promise.resolve();
    },
  };
}

describe("REQ-DATA-011, REQ-NFR-016, REQ-NFR-019: remaining admin routes", () => {
  it("REQ-DATA-011 AC4: an admin replays a dead-lettered message with its original ID", async () => {
    const b = bench();
    const sent: unknown[] = [];
    const queue = { send: (body: unknown) => (sent.push(body), Promise.resolve()) };
    b.deps.Queues = {
      Publication: queue,
      Document: queue,
      Text: queue,
      Model: queue,
      Embedding: queue,
    };
    const admin = await b.bootstrapAdmin();
    const envelope = {
      MessageId: "fetch:openalex:1",
      Type: "source.fetch_page",
      SchemaVersion: "1",
      Ids: { RunId: "ir_1", Source: "openalex" },
      Attempt: 3,
    };
    b.raw
      .prepare(
        `INSERT INTO queue_message_log (id, message_id, type, schema_version, status, attempts, dead_letter, updated_at, created_at, payload_json)
         VALUES ('qml_1', ?, 'source.fetch_page', '1', 'dead-lettered', 3, 1, ?, ?, ?)`,
      )
      .run(
        envelope.MessageId,
        "2026-12-14T10:00:00.000Z",
        "2026-12-14T10:00:00.000Z",
        JSON.stringify(envelope),
      );

    const replayed = await admin.send("POST", "/admin/queue/replay", {
      MessageId: envelope.MessageId,
    });
    expect(replayed.Status).toBe(200);
    expect(ReplayQueueResponseSchema.parse(replayed.Body)).toEqual({
      MessageId: envelope.MessageId,
      Outcome: "replayed",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ MessageId: envelope.MessageId, Attempt: 0 });
    expect(
      b.raw
        .prepare("SELECT status FROM queue_message_log WHERE message_id = ?")
        .get(envelope.MessageId),
    ).toEqual({ status: "pending" });
  });

  it("REQ-DATA-011: replay answers 503 when the queues are not bound", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    const response = await admin.send("POST", "/admin/queue/replay", { MessageId: "missing" });
    expect(response.Status).toBe(503);
    expect(code(response.Body)).toBe("unavailable");
  });

  it("REQ-NFR-016: an admin exports one user's personal data without session tokens", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    await b.addUser(admin, "ada@example.com", "analyst");
    const users = z
      .object({ Users: z.array(z.object({ Id: z.string(), Email: z.string() })) })
      .parse((await admin.send("GET", "/admin/users")).Body).Users;
    const ada = users.find((user) => user.Email === "ada@example.com");
    expect(ada).toBeDefined();
    const exported = await admin.send("GET", `/admin/dsar/${ada?.Id ?? ""}`);
    expect(exported.Status).toBe(200);
    const body = DsarResponseSchema.parse(exported.Body);
    expect(body.User.Email).toBe("ada@example.com");
    expect(body.Sessions.length).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toMatch(/token/iu);
    expect(body.Decisions).toEqual([]);
    expect(JSON.stringify((await admin.send("GET", "/admin/audit")).Body)).toContain(
      "user.exported",
    );
    expect((await admin.send("GET", "/admin/dsar/usr_none")).Status).toBe(404);
  });

  it("REQ-NFR-016 AC2: an admin erases an author and a second call reports already erased", async () => {
    const b = bench();
    const store = memoryStore();
    b.deps.Erase = { Documents: store, HashAuthorId: createAuthorKeyHasher(KEY) };
    const admin = await b.bootstrapAdmin();
    b.raw
      .prepare("INSERT INTO author (id, display_name, orcid) VALUES (?, ?, ?)")
      .run("aut_1", "Ada Lovelace", "0000-0001-2345-6789");
    const erased = await admin.send("POST", "/admin/authors/aut_1/erase", {
      Reason: "author-request",
    });
    expect(erased.Status).toBe(200);
    expect(EraseAuthorResponseSchema.parse(erased.Body).Outcome).toBe("erased");
    expect(b.raw.prepare("SELECT id FROM author WHERE id = ?").get("aut_1")).toBeUndefined();
    expect(store.objects.size).toBe(1);
    expect(JSON.stringify((await admin.send("GET", "/admin/audit")).Body)).toContain(
      "author.erased",
    );
    const again = await admin.send("POST", "/admin/authors/aut_1/erase", {
      Reason: "author-request",
    });
    expect(EraseAuthorResponseSchema.parse(again.Body).Outcome).toBe("already-erased");
  });

  it("REQ-NFR-019 AC2: an admin reads one stored run report", async () => {
    const b = bench();
    const admin = await b.bootstrapAdmin();
    b.raw
      .prepare(
        `INSERT INTO ingestion_run (id, source, started_at, ended_at, counts_json, failures_json, status)
         VALUES ('ir_report', 'openalex', ?, ?, ?, '[]', 'succeeded')`,
      )
      .run(
        "2026-12-14T06:00:00.000Z",
        "2026-12-14T06:10:00.000Z",
        JSON.stringify({
          Fetched: 1,
          Created: 1,
          Updated: 0,
          Skipped: 0,
          Failed: 0,
          DeadLettered: 0,
        }),
      );
    const report = await admin.send("GET", "/admin/runs/ir_report");
    expect(report.Status).toBe(200);
    expect(AdminRunResponseSchema.parse(report.Body)).toMatchObject({
      Id: "ir_report",
      Kind: "ingestion",
      Status: "succeeded",
    });
    expect((await admin.send("GET", "/admin/runs/run_none")).Status).toBe(404);
  });
});
