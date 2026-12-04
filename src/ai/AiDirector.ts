import { GameEngine } from '../core/Engine';
import { Rng } from '../core/Rng';
import { GameRules, PlayerId } from '../core/RulesInterface';
import { DistilledEngine } from './DistilledEngine';
import { safetyNetMove, WeightedMove } from './IntelligentRandom';
import { LlmClient } from './LlmClient';

export type AiTier = 'llm' | 'distilled' | 'safety-net';

export interface AiDecision<M> {
  move: M;
  tier: AiTier;
  /** The model's explanation, when tier is 'llm'. */
  reasoning?: string;
  /** The best few moves the distilled engine weighed, when tier is 'distilled'. */
  candidates?: WeightedMove<M>[];
  /** Why each higher tier was skipped. */
  fallbackReasons: string[];
}

export interface AiDirectorOptions {
  /** Live LLM. Leave out (or use mode 'offline') to play from the distilled heuristics only. */
  llm?: LlmClient;
  mode?: 'online' | 'offline';
  timeoutMs?: number;
  seed?: number;
  logger?: Pick<Console, 'warn'>;
}

export class TimeoutError extends Error {}

/** Runs `run` with an abort signal that fires after `ms`; rejects with TimeoutError even if `run` ignores the signal. */
export async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(`no answer within ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Chooses AI moves through three tiers, each checked by the rules engine before it is used:
 *   1. the live LLM (online mode, with a timeout),
 *   2. the distilled heuristics from gameHeuristics.ts,
 *   3. the safety net: the variant's rule-based fallback, or a random safe legal move.
 */
export class AiDirector<S, M> {
  readonly mode: 'online' | 'offline';
  readonly timeoutMs: number;
  private readonly llm: LlmClient | undefined;
  private readonly rng: Rng;
  private readonly distilled: DistilledEngine;
  private readonly logger: Pick<Console, 'warn'>;

  constructor(
    readonly rules: GameRules<S, M>,
    options: AiDirectorOptions = {},
  ) {
    this.llm = options.llm;
    this.mode = options.mode ?? (options.llm ? 'online' : 'offline');
    this.timeoutMs = options.timeoutMs ?? 3000;
    this.rng = new Rng(options.seed ?? Date.now());
    this.distilled = new DistilledEngine(this.rng);
    this.logger = options.logger ?? console;
  }

  async getNextMove(state: S, playerId: PlayerId | null = this.rules.currentPlayer(state)): Promise<AiDecision<M>> {
    if (playerId === null) throw new Error('The game is over; there is no move to make');
    const fallbackReasons: string[] = [];

    if (this.mode === 'online' && this.llm) {
      const llm = this.llm;
      try {
        const choice = await withTimeout((signal) => llm.chooseMove(this.rules, state, playerId, signal), this.timeoutMs);
        const check = this.rules.isValidMove(state, playerId, choice.move);
        if (check.ok) return { move: choice.move, tier: 'llm', reasoning: choice.reasoning, fallbackReasons };
        fallbackReasons.push(`LLM proposed an illegal move: ${check.reason}`);
      } catch (error) {
        fallbackReasons.push(`LLM unavailable: ${errorMessage(error)}`);
      }
      this.logger.warn(`[AiDirector] offline fallback for ${playerId}: ${fallbackReasons.at(-1)}`);
    }

    try {
      const { move, candidates } = this.distilled.chooseMove(this.rules, state, playerId);
      const check = this.rules.isValidMove(state, playerId, move);
      if (check.ok) return { move, tier: 'distilled', candidates: candidates.slice(0, 3), fallbackReasons };
      fallbackReasons.push(`Distilled engine proposed an illegal move: ${check.reason}`);
    } catch (error) {
      fallbackReasons.push(`Distilled engine failed: ${errorMessage(error)}`);
    }

    return { move: safetyNetMove(this.rules, state, playerId, this.rng), tier: 'safety-net', fallbackReasons };
  }

  /** Decides and submits the current player's move. */
  async playTurn(engine: GameEngine<S, M>): Promise<AiDecision<M>> {
    const playerId = engine.currentPlayer();
    const decision = await this.getNextMove(engine.getState(), playerId);
    const result = engine.submit(playerId!, decision.move);
    if (!result.ok) throw new Error(`Engine rejected a validated ${decision.tier} move: ${result.reason}`);
    return decision;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
