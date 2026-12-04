import { Rng } from '../core/Rng';
import { GameRules, PlayerId } from '../core/RulesInterface';
import { RISKY_MOVE_TYPES, SelectionProfile } from './gameHeuristics';

export interface WeightedMove<M> {
  move: M;
  /** Higher is better. */
  weight: number;
  /** Always play this one (e.g. a winning declaration). */
  forced?: boolean;
  note?: string;
}

/**
 * Picks among the best few candidates instead of always the single best, so the bot is not
 * predictable: the top `topK` moves within `maxRegret` of the best are drawn with `rankOdds`.
 */
export function pickIntelligent<M>(candidates: readonly WeightedMove<M>[], profile: SelectionProfile, rng: Rng): WeightedMove<M> {
  if (candidates.length === 0) throw new Error('No candidate moves to choose from');
  const forced = candidates.find((c) => c.forced);
  if (forced) return forced;

  const sorted = [...candidates].sort((a, b) => b.weight - a.weight);
  const pool = sorted.slice(0, profile.topK).filter((c) => sorted[0].weight - c.weight <= profile.maxRegret);
  const odds = pool.map((_, i) => profile.rankOdds[i] ?? 0);
  const total = odds.reduce((a, b) => a + b, 0);
  if (total <= 0) return pool[0];
  let roll = rng.next() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= odds[i];
    if (roll < 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/**
 * Tier 3: the variant's own rule-based fallback if it produces a legal move, otherwise a random
 * legal move, avoiding round-ending moves (show/declare) unless they are the only option.
 */
export function safetyNetMove<S, M>(rules: GameRules<S, M>, state: S, playerId: PlayerId, rng: Rng): M {
  try {
    const move = rules.fallbackMove(state, playerId);
    if (rules.isValidMove(state, playerId, move).ok) return move;
  } catch {
    // Fall through to a random legal move.
  }
  const legal = rules.legalMoves(state, playerId);
  if (legal.length === 0) throw new Error(`${playerId} has no legal move`);
  // Unknown variants get every risky type we know of, to stay cautious.
  const risky = RISKY_MOVE_TYPES[rules.id] ?? Object.values(RISKY_MOVE_TYPES).flat();
  const safe = legal.filter((m) => !risky.includes((m as { type?: string }).type ?? ''));
  const pool = safe.length > 0 ? safe : legal;
  return pool[rng.int(pool.length)];
}
