import {
  FakeWorkersAi,
  type FakeCall,
  type FakeReply,
  type WorkersAiBinding,
  type WorkersAiRunOptions,
} from "@roi/models";

/**
 * A scripted Workers AI binding whose replies are queued per step: Market Analysis,
 * Competition, and Relevance run in parallel, so one FIFO queue would hand a reply to the wrong
 * step. The step is the gateway metadata `Step` that `callModel` sets (ADR 0054).
 */
export class StepKeyedAi implements WorkersAiBinding {
  readonly Calls: FakeCall[] = [];
  aiGatewayLogId: string | null = null;
  private readonly byStep: Map<string, FakeWorkersAi>;

  constructor(replies: Record<string, FakeReply[]>) {
    this.byStep = new Map(
      Object.entries(replies).map(([step, list]) => [step, new FakeWorkersAi(list)]),
    );
  }

  /** Replies not used yet, per step. */
  get Remaining(): Record<string, number> {
    return Object.fromEntries([...this.byStep].map(([step, ai]) => [step, ai.Remaining]));
  }

  /** The calls of one step, in order. */
  callsOf(step: string): FakeCall[] {
    return this.Calls.filter((call) => call.Options.gateway.metadata?.Step === step);
  }

  async run(
    model: string,
    inputs: Record<string, unknown>,
    options: WorkersAiRunOptions,
  ): Promise<unknown> {
    this.Calls.push({ Model: model, Inputs: inputs, Options: options });
    this.aiGatewayLogId = `log_${this.Calls.length}`;
    const step = String(options.gateway.metadata?.Step ?? "");
    const ai = this.byStep.get(step);
    if (!ai) {
      throw new Error(`StepKeyedAi has no replies for step ${step}`);
    }
    return ai.run(model, inputs, options);
  }
}
