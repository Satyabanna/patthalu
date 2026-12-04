import { Card, parseCard } from '../src/core/Card';
import { DrawDiscardPhase, DrawDiscardState } from '../src/core/DrawDiscard';

/** "AS 10H JK#1" -> cards. */
export const cards = (codes: string): Card[] => codes.split(/\s+/).filter(Boolean).map(parseCard);

export const ids = (codes: string): string[] => cards(codes).map((c) => c.id);

/** Builds a table by hand. Default stock/discard cards use copy #9 so they never clash with hand cards. */
export function table(
  hands: Record<string, string>,
  opts: { stock?: string; discard?: string; wildRank?: number | null; phase?: DrawDiscardPhase; turn?: number } = {},
): DrawDiscardState {
  return {
    seats: Object.entries(hands).map(([id, codes]) => ({ id, hand: cards(codes) })),
    stock: cards(opts.stock ?? '2C#9 3C#9 4C#9'),
    discardPile: cards(opts.discard ?? '5D#9'),
    turn: opts.turn ?? 0,
    turnsPlayed: 0,
    phase: opts.phase ?? 'draw',
    wildCard: null,
    wildRank: opts.wildRank ?? null,
    jokerSeenBy: null,
    result: null,
  };
}

export function cardsInPlay(state: DrawDiscardState): number {
  return state.stock.length + state.discardPile.length + state.seats.reduce((n, s) => n + s.hand.length, 0);
}
