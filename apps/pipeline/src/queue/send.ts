import { type QueueMessageEnvelope } from "@roi/models";

import { SEND_BATCH_LIMIT, type QueueSender } from "./types.js";

/** Sends envelopes in batches of up to 100, one request each instead of one per message. */
export async function sendEnvelopes(
  queue: QueueSender,
  envelopes: readonly QueueMessageEnvelope[],
): Promise<void> {
  for (let start = 0; start < envelopes.length; start += SEND_BATCH_LIMIT) {
    await queue.sendBatch(
      envelopes.slice(start, start + SEND_BATCH_LIMIT).map((body) => ({ body })),
    );
  }
}
