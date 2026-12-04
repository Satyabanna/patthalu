import { ACE, Card, createDeck, isPrintedJoker } from '../core/Card';

/** Three-card hand ranking (Teen Patti / flush), weakest category first. */
export const CATEGORIES = ['high-card', 'pair', 'color', 'sequence', 'pure-sequence', 'trail'] as const;
export type ThreeCardCategory = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<ThreeCardCategory, string> = {
  'high-card': 'High card',
  pair: 'Pair',
  color: 'Color (same suit)',
  sequence: 'Sequence',
  'pure-sequence': 'Pure sequence (same-suit run)',
  trail: 'Trail (three of a kind)',
};

export interface ThreeCardHand {
  category: ThreeCardCategory;
  /** Tie-breakers, compared left to right (Ace = 14). */
  ranks: number[];
}

const aceHigh = (rank: number) => (rank === ACE ? 14 : rank);

export function evaluateThreeCard(cards: readonly Card[]): ThreeCardHand {
  if (cards.length !== 3 || cards.some(isPrintedJoker)) throw new Error('A 3-card hand needs exactly three non-joker cards');
  const r = cards.map((c) => aceHigh(c.rank)).sort((a, b) => b - a);
  const sameSuit = cards.every((c) => c.suit === cards[0].suit);
  const run = sequenceValue(r);
  if (r[0] === r[2]) return { category: 'trail', ranks: [r[0]] };
  if (run !== null) return { category: sameSuit ? 'pure-sequence' : 'sequence', ranks: [run] };
  if (sameSuit) return { category: 'color', ranks: r };
  if (r[0] === r[1] || r[1] === r[2]) {
    const pair = r[1];
    return { category: 'pair', ranks: [pair, r[0] === r[1] ? r[2] : r[0]] };
  }
  return { category: 'high-card', ranks: r };
}

/** A-2-3 is the top run, then A-K-Q (14), K-Q-J down to 4-3-2. Null if not a run. */
function sequenceValue(desc: number[]): number | null {
  if (desc[0] === 14 && desc[1] === 3 && desc[2] === 2) return 15;
  if (desc[0] - desc[1] === 1 && desc[1] - desc[2] === 1) return desc[0];
  return null;
}

/** Positive if `a` beats `b`, negative if it loses, 0 for a tie. */
export function compareHands(a: ThreeCardHand, b: ThreeCardHand): number {
  const byCategory = CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category);
  if (byCategory !== 0) return byCategory;
  for (let i = 0; i < a.ranks.length; i++) if (a.ranks[i] !== b.ranks[i]) return a.ranks[i] - b.ranks[i];
  return 0;
}

let percentiles: Map<string, number> | null = null;
const handKey = (h: ThreeCardHand) => `${h.category}:${h.ranks.join(',')}`;

/** Share of all 22,100 possible hands this one beats (ties count half): ~0 for 2-3-5 offsuit, ~1 for A-A-A. */
export function handPercentile(cards: readonly Card[]): number {
  if (!percentiles) percentiles = buildPercentiles();
  return percentiles.get(handKey(evaluateThreeCard(cards)))!;
}

function buildPercentiles(): Map<string, number> {
  const deck = createDeck();
  const counts = new Map<string, { hand: ThreeCardHand; n: number }>();
  for (let i = 0; i < deck.length; i++)
    for (let j = i + 1; j < deck.length; j++)
      for (let k = j + 1; k < deck.length; k++) {
        const hand = evaluateThreeCard([deck[i], deck[j], deck[k]]);
        const key = handKey(hand);
        const entry = counts.get(key);
        if (entry) entry.n++;
        else counts.set(key, { hand, n: 1 });
      }
  const total = [...counts.values()].reduce((sum, e) => sum + e.n, 0);
  const sorted = [...counts.entries()].sort((a, b) => compareHands(a[1].hand, b[1].hand));
  const out = new Map<string, number>();
  let below = 0;
  for (const [key, { n }] of sorted) {
    out.set(key, (below + n / 2) / total);
    below += n;
  }
  return out;
}
