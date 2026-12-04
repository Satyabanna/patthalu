import { Card } from './Card';
import { Rng } from './Rng';

export type PlayerId = string;

export type ValidationResult = { ok: true } | { ok: false; reason: string };

export const ok: ValidationResult = { ok: true };

export function invalid(reason: string): ValidationResult {
  return { ok: false, reason };
}

/**
 * Rejects anything that isn't an object with a known `type` and only that type's fields, so an
 * ambiguous move such as {type: 'discard', cardIds: [...], cardId: ...} never gets guessed at.
 * Field values are left to the variant's own checks.
 */
export function checkMoveShape(move: unknown, fields: Record<string, readonly string[]>): ValidationResult {
  if (typeof move !== 'object' || move === null || Array.isArray(move)) return invalid(`Unknown move: ${JSON.stringify(move)}`);
  const { type, ...rest } = move as Record<string, unknown>;
  if (typeof type !== 'string' || !Object.hasOwn(fields, type)) return invalid(`Unknown move: ${JSON.stringify(move)}`);
  const extra = Object.keys(rest).filter((key) => !fields[type].includes(key));
  return extra.length ? invalid(`Unexpected field(s) for a ${type} move: ${extra.join(', ')}`) : ok;
}

/**
 * Contract every game variant implements. States are plain JSON-safe data and rules never
 * mutate their inputs, so the engine can snapshot, replay and serialize freely.
 */
export interface GameRules<S, M> {
  readonly id: string;
  readonly name: string;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  /** Whether calculateScore() rewards the lowest or the highest number. */
  readonly scoring: 'lower-wins' | 'higher-wins';

  setup(playerIds: readonly PlayerId[], rng: Rng): S;

  /** Whose move it is, or null once the game is over. */
  currentPlayer(state: S): PlayerId | null;

  /** Checks a move without applying it. Must tolerate malformed input, since moves may come from an LLM. */
  isValidMove(state: S, playerId: PlayerId, move: M): ValidationResult;

  /** Returns the state after a move that passed isValidMove(). */
  applyMove(state: S, playerId: PlayerId, move: M, rng: Rng): S;

  legalMoves(state: S, playerId: PlayerId): M[];

  /** A simple rule-based legal move, used when a player (or the LLM) fails to produce a valid one. */
  fallbackMove(state: S, playerId: PlayerId): M;

  isGameOver(state: S): boolean;

  /** Live scores during play; final scores once the game is over. */
  calculateScore(state: S): Record<PlayerId, number>;

  /** Everything the given player may see, as JSON-safe data. Hidden information is left out. */
  playerView(state: S, playerId: PlayerId): Record<string, unknown>;

  // Introspection for the fuzz sandbox (optional).

  /** Every card in play; the set must never change during a game. */
  allCards?(state: S): Card[];

  /** Ids of cards `playerId` must not be able to see right now. */
  hiddenFrom?(state: S, playerId: PlayerId): string[];
}
