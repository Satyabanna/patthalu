import { MoveModel, MoveReply, MoveRequest } from './LlmClient';

export interface MockMoveModelOptions {
  /** Which move to pick: a fixed index, or computed from the request. Defaults to move 0. */
  choose?: number | ((request: MoveRequest) => number);
  /** Simulated network latency. Honors the abort signal. */
  delayMs?: number;
  /** Throw this instead of answering, to simulate an outage. */
  fail?: Error;
}

/** Stand-in for the Claude API with canned answers, so game loops can be tested without spending tokens. */
export class MockMoveModel implements MoveModel {
  calls = 0;

  constructor(private readonly options: MockMoveModelOptions = {}) {}

  async complete(request: MoveRequest, signal: AbortSignal): Promise<MoveReply> {
    this.calls++;
    const { choose = 0, delayMs = 0, fail } = this.options;
    if (delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new Error('aborted'));
        });
      });
    }
    if (fail) throw fail;
    const index = typeof choose === 'function' ? choose(request) : choose;
    return { reasoning: `mock picked move ${index}`, chosen_move_index: index };
  }
}
