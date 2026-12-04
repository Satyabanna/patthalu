import { ACE, Card, KING, SUITS } from '@engine/core/Card';
import { DrawDiscardState } from '@engine/core/DrawDiscard';
import { PlayerId } from '@engine/core/RulesInterface';
import { LeastCountRules } from '@engine/variants/LeastCount';
import { RummyRules } from '@engine/variants/Rummy';
import { arrangeHand, classifyGroup, isPureSequence, isSet, rummyCardPoints } from '@engine/variants/RummyMelds';
import { holeClass } from '@engine/ai/DistilledEngine';
import { PokerRules, PokerState } from '@engine/variants/Poker';
import { bestHand, describePokerHand, POKER_CATEGORIES } from '@engine/variants/PokerHands';
import { TeenPattiRules, TeenPattiState } from '@engine/variants/TeenPatti';
import { CATEGORIES, CATEGORY_LABELS, evaluateThreeCard } from '@engine/variants/ThreeCardHands';
import { AnyRules } from './session';

export type GroupTone = 'pure' | 'impure' | 'set' | 'zero' | 'loose' | 'neutral';

export interface HandGroup {
  key: string;
  label: string;
  tone: GroupTone;
  cards: Card[];
}

export interface HandLayout {
  groups: HandGroup[];
  /** Headline for the player's own score pill, e.g. "Score 12" or "Points 34". */
  scoreLabel: string;
  scoreValue: string;
  faceDown: boolean;
}

const suitIndex = (c: Card) => (c.suit === null ? SUITS.length : SUITS.indexOf(c.suit));

/** Runs read naturally: an Ace sits high when the run contains a King. */
export function sortRun(cards: Card[]): Card[] {
  const aceHigh = cards.some((c) => c.rank === KING);
  const rank = (c: Card) => (c.rank === ACE && aceHigh ? 14 : c.rank === 0 ? 99 : c.rank);
  return [...cards].sort((a, b) => rank(a) - rank(b));
}

function bySuitThenRank(cards: Card[]): Card[] {
  return [...cards].sort((a, b) => suitIndex(a) - suitIndex(b) || a.rank - b.rank);
}

/** Loose cards split into one cluster per suit, so they read like the rest of the hand. */
function looseClusters(cards: Card[], label: (cluster: Card[]) => string): HandGroup[] {
  const bySuit = new Map<number, Card[]>();
  for (const c of bySuitThenRank(cards)) bySuit.set(suitIndex(c), [...(bySuit.get(suitIndex(c)) ?? []), c]);
  return [...bySuit.entries()].map(([suit, group]) => ({ key: `loose-${suit}`, label: label(group), tone: 'loose' as const, cards: group }));
}

export function layoutHand(rules: AnyRules, state: unknown, playerId: PlayerId): HandLayout {
  if (rules instanceof PokerRules) {
    const s = state as PokerState;
    const seat = s.seats.find((x) => x.id === playerId)!;
    let label = holeClass(seat.hand).replace(/s$/, ' suited').replace(/o$/, ' offsuit');
    let tone: GroupTone = 'neutral';
    if (s.board.length >= 3) {
      const best = bestHand([...seat.hand, ...s.board]);
      label = describePokerHand(best);
      const rank = POKER_CATEGORIES.indexOf(best.category);
      tone = rank >= POKER_CATEGORIES.indexOf('straight') ? 'pure' : rank >= POKER_CATEGORIES.indexOf('pair') ? 'set' : 'neutral';
    }
    if (seat.folded) label = 'Folded';
    return { groups: [{ key: 'hand', label, tone, cards: seat.hand }], scoreLabel: seat.committed > 0 ? `Stack · bet ${seat.committed}` : 'Stack', scoreValue: String(seat.stack), faceDown: false };
  }
  if (rules instanceof TeenPattiRules) {
    const s = state as TeenPattiState;
    const seat = s.seats.find((x) => x.id === playerId)!;
    const visible = seat.seen || s.phase === 'finished';
    // Unseen cards may arrive blank from a server, so only score a hand you can see.
    const category = visible ? evaluateThreeCard(seat.hand).category : 'high-card';
    const strength: GroupTone = !visible ? 'neutral' : CATEGORIES.indexOf(category) >= CATEGORIES.indexOf('sequence') ? 'pure' : category === 'high-card' ? 'neutral' : 'set';
    return {
      groups: [{ key: 'hand', label: visible ? CATEGORY_LABELS[category] : 'Playing blind', tone: strength, cards: bySuitThenRank(seat.hand) }],
      scoreLabel: 'In pot',
      scoreValue: String(seat.contributed),
      faceDown: !visible,
    };
  }

  const table = state as DrawDiscardState;
  const hand = table.seats.find((x) => x.id === playerId)!.hand;
  const wild = table.wildRank;

  if (rules instanceof LeastCountRules) {
    const { score, zeroGroups } = rules.scoreBreakdown(hand, wild);
    const zeroIds = new Set(zeroGroups.flatMap((g) => g.cards.map((c) => c.id)));
    const loose = hand.filter((c) => !zeroIds.has(c.id));
    // Discards go by rank, so same-rank loose cards sit together: they can be dumped in one go.
    const byRank = new Map<number, Card[]>();
    for (const c of loose) byRank.set(c.rank, [...(byRank.get(c.rank) ?? []), c]);
    const pairs = rules.options.multiDiscard ? [...byRank.values()].filter((g) => g.length > 1 && g[0].rank !== 0) : [];
    const paired = new Set(pairs.flat().map((c) => c.id));
    return {
      groups: [
        ...zeroGroups.map((g, i) => ({ key: `zero-${i}`, label: g.kind === 'sequence' ? 'Zero run' : 'Zero set', tone: 'zero' as const, cards: sortRun(g.cards) })),
        ...pairs.map((g) => ({ key: `rank-${g[0].rank}`, label: `Same rank · ${rules.handTotal(g, wild)}`, tone: 'set' as const, cards: bySuitThenRank(g) })),
        ...looseClusters(
          loose.filter((c) => !paired.has(c.id)),
          (cluster) => `${rules.handTotal(cluster, wild)} pts`,
        ),
      ],
      scoreLabel: 'Score',
      scoreValue: String(score),
      faceDown: false,
    };
  }

  if (rules instanceof RummyRules) {
    const arrangement = arrangeHand(hand, wild);
    const penalty = Math.min(rules.options.maxPoints, rules.analyze(hand, wild).penalty);
    const kindOrder = { 'pure-sequence': 0, 'impure-sequence': 1, set: 2 };
    const labels = { 'pure-sequence': 'Pure sequence', 'impure-sequence': 'Impure sequence', set: 'Set' };
    const tones = { 'pure-sequence': 'pure', 'impure-sequence': 'impure', set: 'set' } as const;
    return {
      groups: [
        ...[...arrangement.groups]
          .sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind])
          .map((g, i) => ({ key: `${g.kind}-${i}`, label: labels[g.kind], tone: tones[g.kind], cards: g.kind === 'set' ? g.cards : sortRun(g.cards) })),
        ...looseClusters(arrangement.deadwood, (cluster) => `Loose · ${cluster.reduce((sum, c) => sum + rummyCardPoints(c, wild), 0)}`),
      ],
      scoreLabel: 'Points',
      scoreValue: String(penalty),
      faceDown: false,
    };
  }

  return { groups: [{ key: 'hand', label: '', tone: 'neutral', cards: hand }], scoreLabel: '', scoreValue: '', faceDown: false };
}

/** Least Count and Rummy let the player arrange their own groups. */
export function canGroup(rules: AnyRules): boolean {
  return rules instanceof LeastCountRules || rules instanceof RummyRules;
}

/**
 * Keeps a player-made arrangement in step with the hand: cards that left are dropped, and cards
 * that arrived (draws) collect in one trailing group, so nothing the player built moves around.
 */
export function syncArrangement(arrangement: string[][], handIds: readonly string[]): string[][] {
  const inHand = new Set(handIds);
  const kept = arrangement.map((g) => g.filter((id) => inHand.has(id))).filter((g) => g.length > 0);
  const placed = new Set(kept.flat());
  const fresh = handIds.filter((id) => !placed.has(id));
  return fresh.length ? [...kept, fresh] : kept;
}

/** A sorted hand frozen as a player arrangement: the best grouping, plus which cards it left loose. */
export interface SortedHand {
  groups: string[][];
  /** Cards Sort put in loose clusters; a group of only these reads "Loose", not "Invalid". */
  looseIds: string[];
}

export function sortedArrangement(rules: AnyRules, state: unknown, playerId: PlayerId): SortedHand {
  const { groups } = layoutHand(rules, state, playerId);
  return {
    groups: groups.map((g) => g.cards.map((c) => c.id)),
    looseIds: groups.filter((g) => g.tone === 'loose').flatMap((g) => g.cards.map((c) => c.id)),
  };
}

/** Moves the selected cards out of their groups into a new group of their own. */
export function groupSelected(arrangement: string[][], selected: readonly string[]): string[][] {
  const chosen = new Set(selected);
  const rest = arrangement.map((g) => g.filter((id) => !chosen.has(id))).filter((g) => g.length > 0);
  return [...rest, [...selected]];
}

/** Labels one player-made group by what it actually is under the variant's rules. */
function labelGroup(rules: AnyRules, cards: Card[], wild: number | null, looseIds: ReadonlySet<string>, setsUnlocked: boolean): Pick<HandGroup, 'label' | 'tone'> {
  if (rules instanceof RummyRules) {
    const kind = cards.length >= 3 ? classifyGroup(cards, wild) : null;
    if (kind) return { label: { 'pure-sequence': 'Pure sequence', 'impure-sequence': 'Impure sequence', set: 'Set' }[kind], tone: { 'pure-sequence': 'pure', 'impure-sequence': 'impure', set: 'set' }[kind] as GroupTone };
    const points = cards.reduce((sum, c) => sum + rummyCardPoints(c, wild), 0);
    const loose = cards.length === 1 || cards.every((c) => looseIds.has(c.id));
    return { label: loose ? `Loose · ${points}` : `Invalid · ${points}`, tone: 'loose' };
  }
  if (rules instanceof LeastCountRules) {
    if (isPureSequence(cards)) return { label: 'Zero run', tone: 'zero' };
    if (setsUnlocked && isSet(cards, wild)) return { label: 'Zero set', tone: 'zero' };
    return { label: `${rules.handTotal(cards, wild)} pts`, tone: 'loose' };
  }
  return { label: '', tone: 'neutral' };
}

/** The hand laid out in the player's own groups, each labelled; the score pill is unchanged. */
export function customLayout(rules: AnyRules, state: unknown, playerId: PlayerId, arrangement: string[][], looseIds: ReadonlySet<string> = new Set()): HandLayout {
  const base = layoutHand(rules, state, playerId);
  const table = state as DrawDiscardState;
  const fullHand = table.seats.find((s) => s.id === playerId)!.hand;
  const byId = new Map(fullHand.map((c) => [c.id, c] as const));
  const setsUnlocked = rules instanceof LeastCountRules && rules.options.setsAfterPure && rules.setsUnlocked(fullHand);
  const groups = arrangement.map((ids, i) => {
    const cards = ids.map((id) => byId.get(id)!).filter(Boolean);
    // Jokers don't count when deciding whether the group reads as a run (Q♥ K♦-joker A♥).
    const naturals = cards.filter((c) => c.rank !== 0 && c.rank !== table.wildRank);
    const sameSuit = naturals.every((c) => c.suit === naturals[0]?.suit);
    const ordered = sameSuit ? sortRun(cards) : bySuitThenRank(cards);
    return { key: `custom-${i}-${ids[0]}`, cards: ordered, ...labelGroup(rules, ordered, table.wildRank, looseIds, setsUnlocked) };
  });
  return { ...base, groups };
}
