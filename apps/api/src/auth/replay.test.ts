import { type QueueMessageEnvelope } from "@roi/models";
import { describe, expect, it } from "vitest";

import { queueOf, type ReplayQueues } from "./replay.js";

const port = () => ({ send: () => Promise.resolve() });

describe("REQ-DATA-011: a replay goes back to the queue of its type", () => {
  it("REQ-DATA-011 AC4: every message type has the queue the pipeline sends it to", () => {
    const queues: ReplayQueues = {
      Publication: port(),
      Document: port(),
      Text: port(),
      Model: port(),
      Embedding: port(),
    };
    const expected: Array<[QueueMessageEnvelope["Type"], keyof ReplayQueues]> = [
      ["source.fetch_page", "Publication"],
      ["retraction.check_page", "Publication"],
      ["document.ingest", "Document"],
      ["document.extract_text", "Text"],
      ["publication.triage", "Model"],
      ["publication.extract", "Model"],
      ["candidate.run", "Model"],
      ["publication.embed", "Embedding"],
    ];
    for (const [type, queue] of expected) {
      expect(queueOf(queues, type), type).toBe(queues[queue]);
    }
  });
});
