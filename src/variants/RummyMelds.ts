import { ACE, Card, isPrintedJoker } from '../core/Card';
import { isJoker } from '../core/DrawDiscard';

/** Meld recognition and hand scoring for 13-card (Indian) Rummy. */

export type GroupKind = 'pure-sequence' | 'impure-sequence' | 'set';

export interface Group {
  kind: GroupKind;
  cards: Card[];
}

/** What a finished hand must contain. */
export interface MeldRequirement {
  /** Pure sequences needed. */
  pure: number;
  /** One of those pure sequences must have 4+ cards. */
  longPure: boolean;
  /** Sequences (pure or impure) needed. */
  seq: number;
}

/** Classic 13-card Rummy: two sequences, one of them pure. */
export const CLASSIC_REQUIREMENT: MeldRequirement = { pure: 1, longPure: false, seq: 2 };
/** Two pure sequences, one of 4+ cards and one of 3+; the rest may be any melds. */
export const PURE_4_3_REQUIREMENT: MeldRequirement = { pure: 2, longPure: true, seq: 0 };
export const NO_REQUIREMENT: MeldRequirement = { pure: 0, longPure: false, seq: 0 };
const ALL_KINDS: ReadonlySet<GroupKind> = new Set(['pure-sequence', 'impure-sequence', 'set']);

export interface HandAnalysis {
  /** Every card fits a valid group, with at least two sequences, one of them pure. */
  canDeclare: boolean;
  /** Lowest-deadwood arrangement meeting the sequence requirement, or null if none exists. */
  arrangement: { groups: Group[]; deadwood: Card[] } | null;
  /** Points this hand would lose if someone else declared now (before any cap). */
  penalty: number;
}

/** A, J, Q, K = 10; 2-10 face value; printed and wild jokers 0. */
export function rummyCardPoints(card: Card, wildRank: number | null): number {
  if (isJoker(card, wildRank)) return 0;
  return card.rank === ACE || card.rank > 10 ? 10 : card.rank;
}

const sortedRanks = (cards: readonly Card[], aceHigh: boolean) =>
  cards.map((c) => (aceHigh && c.rank === ACE ? 14 : c.rank)).sort((a, b) => a - b);

const isConsecutive = (ranks: number[]) => ranks.every((r, i) => i === 0 || r === ranks[i - 1] + 1);

/** 3+ consecutive cards of one suit with no joker standing in. Ace is low (A23) or high (QKA), never both (KA2). */
export function isPureSequence(cards: readonly Card[]): boolean {
  if (cards.length < 3 || cards.some(isPrintedJoker)) return false;
  if (cards.some((c) => c.suit !== cards[0].suit)) return false;
  return isConsecutive(sortedRanks(cards, false)) || isConsecutive(sortedRanks(cards, true));
}

/** A pure sequence, or one whose gaps are filled by printed or wild jokers. */
export function isSequence(cards: readonly Card[], wildRank: number | null): boolean {
  if (cards.length < 3 || cards.length > 13) return false;
  if (isPureSequence(cards)) return true;
  const naturals = cards.filter((c) => !isJoker(c, wildRank));
  const jokers = cards.length - naturals.length;
  if (naturals.some((c) => c.suit !== naturals[0].suit)) return false;
  return [false, true].some((aceHigh) => {
    const ranks = sortedRanks(naturals, aceHigh);
    if (new Set(ranks).size !== ranks.length) return false;
    const gaps = ranks.length === 0 ? 0 : ranks[ranks.length - 1] - ranks[0] + 1 - ranks.length;
    return gaps <= jokers;
  });
}

/** 3 or 4 cards of one rank in different suits; jokers may stand in. */
export function isSet(cards: readonly Card[], wildRank: number | null): boolean {
  if (cards.length < 3 || cards.length > 4) return false;
  const naturals = cards.filter((c) => !isJoker(c, wildRank));
  if (naturals.some((c) => c.rank !== naturals[0].rank)) return false;
  return new Set(naturals.map((c) => c.suit)).size === naturals.length;
}

export function classifyGroup(cards: readonly Card[], wildRank: number | null): GroupKind | null {
  if (isPureSequence(cards)) return 'pure-sequence';
  if (isSequence(cards, wildRank)) return 'impure-sequence';
  if (isSet(cards, wildRank)) return 'set';
  return null;
}

interface Candidate {
  mask: number;
  kind: GroupKind;
  size: number;
}

/** Requirement still open, as small integers: [longPure 0/1, pure 0-2, seq 0-2]. */
type Need = [number, number, number];

/** What is still needed after laying down one group. */
function afterGroup([long, pure, seq]: Need, g: Pick<Candidate, 'kind' | 'size'>): Need {
  if (g.kind === 'pure-sequence') {
    const nextLong = g.size >= 4 ? 0 : long;
    // A short pure run only counts if it still leaves room for the long one.
    pure = pure > 0 && pure - 1 >= nextLong ? pure - 1 : pure;
    long = nextLong;
  }
  if (g.kind !== 'set') seq = Math.max(0, seq - 1);
  return [long, pure, seq];
}

/** All valid groups in the hand as bitmasks, bucketed by their lowest card index. */
function candidateGroups(hand: readonly Card[], wildRank: number | null): Candidate[][] {
  const byLowest: Candidate[][] = hand.map(() => []);
  const picked: Card[] = [];
  // Every meld's natural cards share a suit (sequence) or a rank (set); prune anything else early.
  const couldMeld = () => {
    const naturals = picked.filter((c) => !isJoker(c, wildRank));
    return naturals.every((c) => c.suit === naturals[0].suit) || naturals.every((c) => c.rank === naturals[0].rank);
  };
  const extend = (start: number, mask: number, lowest: number) => {
    for (let i = start; i < hand.length; i++) {
      picked.push(hand[i]);
      if (couldMeld()) {
        const m = mask | (1 << i);
        const low = picked.length === 1 ? i : lowest;
        if (picked.length >= 3) {
          const kind = classifyGroup(picked, wildRank);
          if (kind) byLowest[low].push({ mask: m, kind, size: picked.length });
        }
        if (picked.length < 13) extend(i + 1, m, low);
      }
      picked.pop();
    }
  };
  extend(0, 0, -1);
  return byLowest;
}

/**
 * Finds the best arrangement by exact search over card subsets, then applies the standard
 * counting rules: with a pure sequence and a second sequence only ungrouped cards count; with
 * only a pure sequence everything else counts; with no pure sequence every card counts.
 */
export function analyzeHand(hand: readonly Card[], wildRank: number | null, requirement: MeldRequirement = CLASSIC_REQUIREMENT): HandAnalysis {
  const { best, arrangement, groups, maskPoints, all } = search(hand, wildRank, requirement);
  const total = maskPoints(all);
  const bestPure = Math.max(0, ...groups.flat().filter((g) => g.kind === 'pure-sequence').map((g) => maskPoints(g.mask)));
  const meldedPenalty = best === Infinity ? Infinity : Math.floor(best / 16);
  return {
    canDeclare: best === 0,
    arrangement,
    penalty: Math.min(total, total - bestPure, meldedPenalty),
  };
}

/**
 * The grouping that leaves the fewest loose points, with no sequence requirement. Unlike
 * analyzeHand it always returns groups, so a UI can show partial progress (e.g. a lone set).
 */
export function arrangeHand(hand: readonly Card[], wildRank: number | null): { groups: Group[]; deadwood: Card[] } {
  return search(hand, wildRank, NO_REQUIREMENT).arrangement!;
}

/** True if the hand holds groups meeting the requirement (other cards may stay loose). */
export function holdsRequirement(hand: readonly Card[], requirement: MeldRequirement): boolean {
  if (requirement.pure === 0 && requirement.seq === 0) return true;
  // Only natural pure runs matter, so the wild rank is irrelevant here.
  return search(hand, null, requirement, new Set(['pure-sequence'])).best !== Infinity;
}

/**
 * Exact search over card subsets for the lowest-deadwood arrangement meeting the requirement,
 * using only the allowed kinds of group. `best` is points * 16 + loose cards (Infinity if the
 * requirement can't be met).
 */
export function search(hand: readonly Card[], wildRank: number | null, requirement: MeldRequirement, allowed: ReadonlySet<GroupKind> = ALL_KINDS) {
  const n = hand.length;
  if (n > 16) throw new Error(`Hand too large to analyse: ${n} cards`);
  const points = hand.map((c) => rummyCardPoints(c, wildRank));
  const groups = candidateGroups(hand, wildRank).map((list) => list.filter((g) => allowed.has(g.kind)));
  const maskPoints = (mask: number) => points.reduce((sum, p, i) => (mask & (1 << i) ? sum + p : sum), 0);

  // Cost of a deadwood card = points * 16 + 1, so ties prefer fewer loose cards (jokers included)
  // and cost 0 means everything is grouped. n <= 16 keeps the card count out of the points digit.
  const memo = new Map<number, { cost: number; pick: number }>();
  const lowestBit = (mask: number) => 31 - Math.clz32(mask & -mask);
  const keyOf = (mask: number, [long, pure, seq]: Need) => mask * 18 + long * 9 + pure * 3 + seq;
  const solve = (mask: number, need: Need): number => {
    if (mask === 0) return need.some((x) => x > 0) ? Infinity : 0;
    const key = keyOf(mask, need);
    const hit = memo.get(key);
    if (hit) return hit.cost;
    const low = lowestBit(mask);
    let cost = points[low] * 16 + 1 + solve(mask & ~(1 << low), need);
    let pick = -1;
    groups[low].forEach((g, i) => {
      if ((g.mask & mask) !== g.mask) return;
      const c = solve(mask & ~g.mask, afterGroup(need, g));
      if (c < cost) {
        cost = c;
        pick = i;
      }
    });
    memo.set(key, { cost, pick });
    return cost;
  };

  const all = n === 0 ? 0 : (1 << n) - 1;
  const start: Need = [requirement.longPure ? 1 : 0, requirement.pure, requirement.seq];
  const best = solve(all, start);
  let arrangement: HandAnalysis['arrangement'] = null;
  if (best !== Infinity) {
    arrangement = { groups: [], deadwood: [] };
    let mask = all;
    let need = start;
    while (mask) {
      const low = lowestBit(mask);
      const { pick } = memo.get(keyOf(mask, need))!;
      if (pick < 0) {
        arrangement.deadwood.push(hand[low]);
        mask &= ~(1 << low);
      } else {
        const g = groups[low][pick];
        arrangement.groups.push({ kind: g.kind, cards: hand.filter((_, i) => g.mask & (1 << i)) });
        mask &= ~g.mask;
        need = afterGroup(need, g);
      }
    }
  }
  return { best, arrangement, groups, maskPoints, all };
}
