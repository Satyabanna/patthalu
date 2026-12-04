import Anthropic from '@anthropic-ai/sdk';
import { GameRules, PlayerId } from '../core/RulesInterface';
import { toTableJson } from '../core/StateTranslator';
import { describeVariant, SYSTEM_PROMPT } from './prompts';

/** What the model is asked: a stable system prompt plus this turn's table and numbered legal moves. */
export interface MoveRequest {
  system: string;
  prompt: string;
  moveCount: number;
}

/** The JSON object the model must return. */
export interface MoveReply {
  reasoning: string;
  chosen_move_index: number;
}

/** Anything that can answer a MoveRequest: the live Claude API, or a mock for tests and offline dev. */
export interface MoveModel {
  complete(request: MoveRequest, signal: AbortSignal): Promise<MoveReply>;
}

export const MOVE_REPLY_SCHEMA = {
  type: 'object',
  properties: {
    reasoning: { type: 'string', description: 'One or two sentences on why this move.' },
    chosen_move_index: { type: 'integer', description: 'Index of the chosen move in the legal move list.' },
  },
  required: ['reasoning', 'chosen_move_index'],
  additionalProperties: false,
} as const;

export function parseMoveReply(text: string): MoveReply {
  const data: unknown = JSON.parse(text);
  const reply = data as Partial<MoveReply>;
  if (typeof reply?.reasoning !== 'string' || !Number.isInteger(reply.chosen_move_index)) {
    throw new Error(`Malformed move reply: ${text}`);
  }
  return { reasoning: reply.reasoning, chosen_move_index: reply.chosen_move_index! };
}

export interface AnthropicMoveModelOptions {
  model?: string;
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Supply a configured client; by default one is created on first use from the environment. */
  client?: Anthropic;
}

/** Calls Claude with structured JSON output. Retries are off: the AiDirector's timeout and fallbacks handle failure. */
export class AnthropicMoveModel implements MoveModel {
  private client: Anthropic | undefined;
  readonly model: string;
  readonly effort: NonNullable<AnthropicMoveModelOptions['effort']>;

  constructor(options: AnthropicMoveModelOptions = {}) {
    this.client = options.client;
    this.model = options.model ?? 'claude-opus-5-5';
    this.effort = options.effort ?? 'low';
  }

  async complete(request: MoveRequest, signal: AbortSignal): Promise<MoveReply> {
    this.client ??= new Anthropic({ maxRetries: 0 });
    const response = await this.client.beta.messages.create(
      {
        model: this.model,
        max_tokens: 16000,
        // On a safety decline, the API re-runs the request on a fallback model within the same call.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: this.effort, format: { type: 'json_schema', schema: MOVE_REPLY_SCHEMA } },
        system: request.system,
        messages: [{ role: 'user', content: request.prompt }],
      },
      { signal },
    );
    if (response.stop_reason === 'refusal') {
      throw new Error(`Model declined the request (${response.stop_details?.category ?? 'no category'})`);
    }
    if (response.stop_reason === 'max_tokens') throw new Error('Model ran out of tokens before answering');
    const text = response.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')?.text;
    if (!text) throw new Error('Model returned no text');
    return parseMoveReply(text);
  }
}

export interface LlmMoveChoice<M> {
  move: M;
  reasoning: string;
}

/**
 * Turns a game state into a prompt for one player, asks the model, and maps its answer back to
 * one of the engine's legal moves. Because the model picks from the engine's own list, it can't
 * invent a card; an out-of-range index throws so the caller can fall back.
 */
export class LlmClient {
  constructor(readonly model: MoveModel = new AnthropicMoveModel()) {}

  buildRequest<S, M>(rules: GameRules<S, M>, state: S, playerId: PlayerId): { request: MoveRequest; legalMoves: M[] } {
    const { legalMoves, ...view } = toTableJson(rules, state, playerId);
    const numbered = legalMoves.map((m, i) => `${i}: ${JSON.stringify(m)}`).join('\n');
    const prompt = `${describeVariant(rules as GameRules<unknown, unknown>)}

Current table (your view, as JSON):
${JSON.stringify(view, null, 2)}

Legal moves:
${numbered}`;
    return { request: { system: SYSTEM_PROMPT, prompt, moveCount: legalMoves.length }, legalMoves };
  }

  async chooseMove<S, M>(rules: GameRules<S, M>, state: S, playerId: PlayerId, signal: AbortSignal): Promise<LlmMoveChoice<M>> {
    const { request, legalMoves } = this.buildRequest(rules, state, playerId);
    if (legalMoves.length === 0) throw new Error(`${playerId} has no legal move`);
    const reply = await this.model.complete(request, signal);
    const move = legalMoves[reply.chosen_move_index];
    if (move === undefined) {
      throw new Error(`Model chose move ${reply.chosen_move_index}, but only 0-${legalMoves.length - 1} exist`);
    }
    return { move, reasoning: reply.reasoning };
  }
}
