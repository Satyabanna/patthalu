import { ACE, Card, createDeck } from '../core/Card';
import { Rng } from '../core/Rng';

/** Standard high-poker categories, weakest first (rulebook p. 23). */
export const POKER_CATEGORIES = [
  'high-card',
  'pair',
  'two-pair',
  'three-of-a-kind',
  'straight',
  'flush',
  'full-house',
  'four-of-a-kind',
  'straight-flush',
] as const;
export type PokerCategory = (typeof POKER_CATEGORIES)[number];

export const POKER_LABELS: Record<PokerCategory, string> = {
  'high-card': 'High card',
  pair: 'Pair',
  'two-pair': 'Two pair',
  'three-of-a-kind': 'Three of a kind',
  straight: 'Straight',
  flush: 'Flush',
  'full-house': 'Full house',
  'four-of-a-kind': 'Four of a kind',
  'straight-flush': 'Straight flush',
};

export interface PokerHand {
  category: PokerCategory;
  /** Tie-breakers, compared left to right (Ace = 14; a wheel straight is 5-high). */
  ranks: number[];
  /** The five cards that make the hand. */
  cards: Card[];
}

const high = (c: Card) => (c.rank === ACE ? 14 : c.rank);

/** Highest card of a straight in these distinct descending ranks, or null. Handles A-2-3-4-5. */
function straightHigh(desc: number[]): number | null {
  if (desc.length !== 5) return null;
  if (desc.every((r, i) => i === 0 || r === desc[i - 1] - 1)) return desc[0];
  if (desc[0] === 14 && desc[1] === 5 && desc[2] === 4 && desc[3] === 3 && desc[4] === 2) return 5;
  return null;
}

export function evaluateFive(cards: readonly Card[]): Omit<PokerHand, 'cards'> {
  const ranks = cards.map(high).sort((a, b) => b - a);
  const counts = new Map<number, number>();
  for (const r of ranks) counts.set(r, (counts.get(r) ?? 0) + 1);
  // Group by count, then rank: e.g. a full house K K K 8 8 -> [[13,3],[8,2]].
  const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const straight = straightHigh([...counts.keys()].sort((a, b) => b - a));
  const byGroup = groups.map(([r]) => r);

  if (straight !== null && flush) return { category: 'straight-flush', ranks: [straight] };
  if (groups[0][1] === 4) return { category: 'four-of-a-kind', ranks: byGroup };
  if (groups[0][1] === 3 && groups[1][1] === 2) return { category: 'full-house', ranks: byGroup };
  if (flush) return { category: 'flush', ranks };
  if (straight !== null) return { category: 'straight', ranks: [straight] };
  if (groups[0][1] === 3) return { category: 'three-of-a-kind', ranks: byGroup };
  if (groups[0][1] === 2 && groups[1][1] === 2) return { category: 'two-pair', ranks: byGroup };
  if (groups[0][1] === 2) return { category: 'pair', ranks: byGroup };
  return { category: 'high-card', ranks };
}

/** Positive if `a` beats `b`, negative if it loses, 0 for a tie (suits never break ties). */
export function compareHands(a: Omit<PokerHand, 'cards'>, b: Omit<PokerHand, 'cards'>): number {
  const byCategory = POKER_CATEGORIES.indexOf(a.category) - POKER_CATEGORIES.indexOf(b.category);
  if (byCategory !== 0) return byCategory;
  for (let i = 0; i < a.ranks.length; i++) if (a.ranks[i] !== b.ranks[i]) return a.ranks[i] - b.ranks[i];
  return 0;
}

/** The best five-card hand from 5-7 cards (hole cards plus board; any number of hole cards may play). */
export function bestHand(cards: readonly Card[]): PokerHand {
  if (cards.length < 5) throw new Error('A poker hand needs at least five cards');
  let best: PokerHand | null = null;
  const pick: Card[] = [];
  const choose = (start: number) => {
    if (pick.length === 5) {
      const hand = { ...evaluateFive(pick), cards: [...pick] };
      if (!best || compareHands(hand, best) > 0) best = hand;
      return;
    }
    for (let i = start; i <= cards.length - (5 - pick.length); i++) {
      pick.push(cards[i]);
      choose(i + 1);
      pick.pop();
    }
  };
  choose(0);
  return best!;
}

export function describePokerHand(hand: Omit<PokerHand, 'cards'>): string {
  if (hand.category === 'straight-flush' && hand.ranks[0] === 14) return 'Royal flush';
  return POKER_LABELS[hand.category];
}

/**
 * Monte Carlo share of the pot `hole` wins against `opponents` random hands, given the board so
 * far. Ties count as a split. Uses only cards this player can see.
 */
export function estimateEquity(hole: readonly Card[], board: readonly Card[], opponents: number, samples: number, rng: Rng): number {
  const known = new Set([...hole, ...board].map((c) => c.id));
  const pool = createDeck().filter((c) => !known.has(c.id));
  let share = 0;
  for (let s = 0; s < samples; s++) {
    // Partial Fisher-Yates: draw just the cards this sample needs.
    const need = opponents * 2 + (5 - board.length);
    for (let i = 0; i < need; i++) {
      const j = i + rng.int(pool.length - i);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const runout = [...board, ...pool.slice(opponents * 2, need)];
    const mine = bestHand([...hole, ...runout]);
    let tied = 1;
    let lost = false;
    for (let o = 0; o < opponents && !lost; o++) {
      const cmp = compareHands(bestHand([pool[o * 2], pool[o * 2 + 1], ...runout]), mine);
      if (cmp > 0) lost = true;
      else if (cmp === 0) tied++;
    }
    if (!lost) share += 1 / tied;
  }
  return share / samples;
}
