/** The slice of the Cloudflare Queues API the pipeline uses. */
export interface QueueSender {
  send(body: unknown, options?: { delaySeconds?: number }): Promise<void>;
  /** One request for up to 100 messages (Cloudflare Queues limit). */
  sendBatch(messages: Iterable<{ body: unknown; delaySeconds?: number }>): Promise<void>;
}

/** Most messages one `sendBatch` call may carry. */
export const SEND_BATCH_LIMIT = 100;

/** The longest delay a message can be sent with: 12 hours (Cloudflare Queues limit). */
export const MAX_DELAY_SECONDS = 43_200;

export interface QueueMessageLike {
  readonly id: string;
  readonly body: unknown;
  readonly attempts: number;
  ack(): void;
  /** `delaySeconds` holds the message back before the next delivery (REQ-DATA-011 AC3). */
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatchLike {
  readonly queue: string;
  readonly messages: readonly QueueMessageLike[];
}
