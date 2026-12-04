import { ACE, Card, createDeck } from '../core/Card';
import { currentSeat, DrawDiscardState, findCards, isJoker, knownWildRank } from '../core/DrawDiscard';
import { Rng } from '../core/Rng';
import { GameRules, PlayerId } from '../core/RulesInterface';
import { LeastCountMove, LeastCountRules } from '../variants/LeastCount';
import { RummyMove, RummyRules } from '../variants/Rummy';
import { PokerMove, PokerRules, PokerState } from '../variants/Poker';
import { estimateEquity } from '../variants/PokerHands';
import { TeenPattiMove, TeenPattiRules, TeenPattiState } from '../variants/TeenPatti';
import { handPercentile } from '../variants/ThreeCardHands';
import { LEAST_COUNT_HEURISTICS, POKER_HEURISTICS, RUMMY_HEURISTICS, SelectionProfile, THREE_CARD_HEURISTICS } from './gameHeuristics';
import { pickIntelligent, WeightedMove } from './IntelligentRandom';

export interface DistilledChoice<M> {
  move: M;
  /** Every candidate considered, best first, for logging and debugging. */
  candidates: WeightedMove<M>[];
}

/**
 * Tier 2: plays from the strategy profiles in gameHeuristics. Only sees what the player may
 * see (own hand, discard pile, opponents' card counts). Throws for variants it has no profile for.
 */
export class DistilledEngine {
  constructor(private readonly rng: Rng) {}

  chooseMove<S, M>(rules: GameRules<S, M>, state: S, playerId: PlayerId): DistilledChoice<M> {
    const [candidates, profile] = this.rank(rules, state, playerId);
    if (candidates.length === 0) throw new Error(`No legal move for ${playerId}`);
    const sorted = [...candidates].sort((a, b) => b.weight - a.weight);
    return { move: pickIntelligent(sorted, profile, this.rng).move, candidates: sorted };
  }

  rank<S, M>(rules: GameRules<S, M>, state: S, playerId: PlayerId): [WeightedMove<M>[], SelectionProfile] {
    if (rules instanceof LeastCountRules) {
      const ranked = rankLeastCount(rules, state as DrawDiscardState, playerId);
      return [ranked as WeightedMove<M>[], LEAST_COUNT_HEURISTICS.selection];
    }
    if (rules instanceof RummyRules) {
      const ranked = rankRummy(rules, state as DrawDiscardState, playerId);
      return [ranked as WeightedMove<M>[], RUMMY_HEURISTICS.selection];
    }
    if (rules instanceof PokerRules) {
      const s = state as PokerState;
      const ranked = rankPoker(rules, s, playerId);
      return [ranked as WeightedMove<M>[], s.board.length === 0 ? POKER_HEURISTICS.preflopSelection : POKER_HEURISTICS.postflopSelection];
    }
    if (rules instanceof TeenPattiRules) {
      const ranked = rankTeenPatti(rules, state as TeenPattiState, playerId);
      return [ranked as WeightedMove<M>[], THREE_CARD_HEURISTICS.selection];
    }
    throw new Error(`No distilled strategy for ${rules.id}`);
  }
}

function rankLeastCount(rules: LeastCountRules, state: DrawDiscardState, playerId: PlayerId): WeightedMove<LeastCountMove>[] {
  const H = LEAST_COUNT_HEURISTICS;
  // A closed joker the player hasn't seen yet can't guide them.
  const wildRank = knownWildRank(state, playerId);
  const hand = currentSeat(state).hand;
  const value = (c: Card) => rules.cardValue(c, wildRank);

  return rules.legalMoves(state, playerId).flatMap((move): WeightedMove<LeastCountMove>[] => {
    switch (move.type) {
      case 'show': {
        const opponents = state.seats.filter((s) => s.id !== playerId);
        const limits = H.show.maxTotalByOpponents;
        const danger = opponents.filter((s) => s.hand.length <= H.show.dangerHandSize).length;
        const ownTurns = Math.floor(state.turnsPlayed / state.seats.length);
        const patience = Math.floor(ownTurns / H.show.turnsPerExtraPoint);
        const limit = Math.min(rules.options.showThreshold, limits[Math.min(opponents.length, limits.length - 1)] - danger + patience);
        const score = rules.handScore(hand, wildRank);
        return score <= limit ? [{ move, weight: 100, forced: true, note: `score ${score} <= show limit ${limit}` }] : [];
      }
      case 'draw': {
        if (move.source === 'stock') return [{ move, weight: 0, note: 'unknown card' }];
        const top = state.discardPile.at(-1)!;
        const matches = hand.some((c) => c.rank === top.rank);
        const weight = unseenAverage(rules, state, playerId) - value(top) + (matches ? H.draw.matchRankBonus : 0);
        return [{ move, weight, note: `take ${top.id}` }];
      }
      case 'discard': {
        const cards = findCards(hand, move.cardIds)!;
        const fed = cards.filter((c) => value(c) <= H.discard.feedValue).length;
        // Score actually shed, so breaking up a zero-scoring run or set is not rewarded.
        const weight =
          rules.scoreShed(hand, move.cardIds, wildRank) * H.discard.pointWeight +
          (cards.length - 1) * H.discard.extraCardBonus -
          fed * H.discard.lowCardFeedPenalty;
        return [{ move, weight }];
      }
    }
  });
}

/** Average Least Count value of the cards this player hasn't seen (deck minus own hand, discards and the wild card). */
function unseenAverage(rules: LeastCountRules, state: DrawDiscardState, playerId: PlayerId): number {
  const seen = new Set(
    [...state.seats.find((s) => s.id === playerId)!.hand, ...state.discardPile, ...(state.wildCard ? [state.wildCard] : [])].map(
      (c) => c.id,
    ),
  );
  const unseen = createDeck(rules.options).filter((c) => !seen.has(c.id));
  return unseen.length === 0 ? 0 : rules.handTotal(unseen, knownWildRank(state, playerId)) / unseen.length;
}

function rankRummy(rules: RummyRules, state: DrawDiscardState, playerId: PlayerId): WeightedMove<RummyMove>[] {
  const H = RUMMY_HEURISTICS;
  const wildRank = knownWildRank(state, playerId);
  const hand = currentSeat(state).hand;
  const legal = rules.legalMoves(state, playerId);
  if (legal.length === 0) return [];

  if (state.phase === 'draw') {
    const now = rules.analyze(hand, wildRank);
    return legal.map((move): WeightedMove<RummyMove> => {
      if (move.type !== 'draw' || move.source === 'stock') return { move, weight: H.draw.stockWeight, note: 'unknown card' };
      const top = state.discardPile.at(-1)!;
      const withTop = [...hand, top];
      const after = Math.min(...withTop.map((c) => rules.analyze(without(withTop, c), wildRank).penalty));
      const improvement = now.penalty - after;
      const made = links(top, looseCards(hand, now.arrangement?.deadwood), wildRank);
      const weight =
        improvement >= H.draw.minImprovement || (improvement > 0 && made > 0)
          ? improvement * H.draw.improvementWeight + made * H.draw.linkWeight
          : H.draw.uselessPickupWeight;
      return { move, weight, note: `take ${top.id}: improves ${improvement}, links ${made}` };
    });
  }

  const out: WeightedMove<RummyMove>[] = [];
  for (const card of hand) {
    const rest = without(hand, card);
    const analysis = rules.analyze(rest, wildRank);
    if (analysis.canDeclare) {
      out.push({ move: { type: 'declare', cardId: card.id }, weight: 1000, forced: true, note: 'hand complete' });
    }
    const broken = links(card, looseCards(rest, analysis.arrangement?.deadwood), wildRank);
    const weight =
      -analysis.penalty * H.discard.penaltyWeight -
      broken * H.discard.linkWeight -
      (isJoker(card, wildRank) ? H.discard.jokerKeep : 0);
    out.push({ move: { type: 'discard', cardId: card.id }, weight, note: `leaves ${analysis.penalty} pts, breaks ${broken}` });
  }
  // Every held card is a legal discard (or declaration) in this phase.
  return out;
}

/**
 * Teen Patti. Weights are expected chips per unit of the current chaal cost, so they compare
 * across stakes. A blind player's own cards are never read.
 */
function rankTeenPatti(rules: TeenPattiRules, state: TeenPattiState, playerId: PlayerId): WeightedMove<TeenPattiMove>[] {
  const H = THREE_CARD_HEURISTICS;
  const legal = rules.legalMoves(state, playerId);
  const seat = state.seats[state.turn];
  const rivals = state.seats.filter((s) => !s.packed && s.id !== playerId);
  const opponents = rivals.length;

  if (!seat.seen) {
    if (seat.bets >= H.blindRounds) return legal.filter((m) => m.type === 'see').map((move) => ({ move, weight: 1, forced: true, note: 'time to look' }));
    const blindWeights: Partial<Record<TeenPattiMove['type'], number>> = { chaal: 1, see: H.blind.seeWeight, raise: H.blind.raiseWeight };
    return legal.flatMap((move) => (move.type in blindWeights ? [{ move, weight: blindWeights[move.type]!, note: 'blind' }] : []));
  }

  // Chance of beating every remaining opponent. A blind opponent's hand is random; one who has
  // seen their cards and is still betting probably holds at least the `seenRangeFloor` percentile.
  const p = handPercentile(seat.hand);
  const floor = H.seen.seenRangeFloor;
  const win = rivals.reduce((w, r) => w * (r.seen && r.bets > 0 ? Math.max(0, (p - floor) / (1 - floor)) : p), 1);
  const { chaal, raise, show } = rules.costs(seat, state.stake);
  const pot = state.pot;
  const ev: Record<TeenPattiMove['type'], number> = {
    pack: 0,
    see: -Infinity,
    chaal: (win * pot - (1 - win) * chaal * H.seen.futureCostFactor + H.seen.foldEquity * (1 - win) * pot) / chaal,
    raise:
      (win * pot - (1 - win) * raise * H.seen.futureCostFactor + 2 * H.seen.foldEquity * (1 - win) * pot + (win - 0.5) * raise * H.seen.raiseEdge) /
      chaal,
    show: (win * pot - (1 - win) * show) / chaal,
  };
  const note = `beats a random hand ${(p * 100).toFixed(0)}%, all ${opponents} opponent(s) ~${(win * 100).toFixed(0)}%`;
  return legal.map((move) => ({ move, weight: ev[move.type], note }));
}

/** Starting-hand class like "AKs", "T9o" or "77". */
export function holeClass(hand: readonly Card[]): string {
  const label = (r: number) => ({ 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: 'T' })[r] ?? String(r);
  const [a, b] = hand.map((c) => (c.rank === ACE ? 14 : c.rank)).sort((x, y) => y - x);
  if (a === b) return label(a) + label(b);
  return label(a) + label(b) + (hand[0].suit === hand[1].suit ? 's' : 'o');
}

function preflopTier(hand: readonly Card[]): number {
  const cls = holeClass(hand);
  const tiers = POKER_HEURISTICS.preflopTiers;
  return Number(Object.keys(tiers).find((t) => tiers[Number(t)].includes(cls)) ?? 5);
}

/** Seat position relative to the button: blinds, then early / middle / late; the button is late. */
function position(state: PokerState, seatIndex: number): 'early' | 'middle' | 'late' | 'blinds' {
  const n = state.seats.length;
  const d = (seatIndex - state.button + n) % n;
  if (d === 0) return 'late';
  if (n === 2 || d <= 2) return 'blinds';
  const k = d - 3;
  const m = n - 3;
  return k < m / 3 ? 'early' : k < (2 * m) / 3 ? 'middle' : 'late';
}

/**
 * Hold'em. Preflop: tier and position choose raise / call / fold. Postflop: expected chips (in
 * big blinds) from a Monte Carlo equity estimate against the live opponents. Only the player's
 * own cards and the board are used.
 */
function rankPoker(rules: PokerRules, state: PokerState, playerId: PlayerId): WeightedMove<PokerMove>[] {
  const H = POKER_HEURISTICS;
  const legal = rules.legalMoves(state, playerId);
  if (legal.length === 0) return [];
  const seat = state.seats[state.turn];
  const owes = rules.owes(state, seat);
  const pot = state.seats.reduce((sum, s) => sum + s.total, 0);
  const bb = state.bigBlind;
  const { min, max } = rules.raiseRange(state, seat);
  const raiseTo = (target: number): PokerMove | null => {
    const to = Math.round(target);
    if (to >= max) return legal.find((m) => m.type === 'allin') ?? null;
    const move: PokerMove = { type: 'raise', to: Math.max(min, to) };
    return rules.isValidMove(state, playerId, move).ok ? move : null;
  };

  if (state.board.length === 0) {
    const tier = preflopTier(seat.hand);
    const raised = state.currentBet > bb;
    const pos = position(state, state.turn);
    const headsUp = state.seats.length === 2;
    const facing = headsUp ? H.headsUp : H.facingRaise;
    const openMax = headsUp ? (pos === 'late' ? H.headsUp.buttonOpenMaxTier : H.openRaiseMaxTier.blinds) : H.openRaiseMaxTier[pos];
    const plan = raised ? (tier <= facing.threeBetMaxTier ? 'raise' : tier <= facing.callMaxTier ? 'call' : 'fold') : tier <= openMax ? 'raise' : 'fold';
    const limpers = state.seats.filter((s) => s.committed === bb && s !== seat).length - 1;
    const target = raised ? state.currentBet * H.sizing.threeBetMultiple : bb * (H.sizing.openBigBlinds + Math.max(0, limpers));
    const raise = raiseTo(target);
    const note = `${holeClass(seat.hand)} tier ${tier}, ${pos}${raised ? ', facing a raise' : ''}`;
    const out: WeightedMove<PokerMove>[] = [];
    for (const move of legal) {
      let weight = 0;
      if (move.type === 'check') weight = plan === 'fold' ? 1 : 0.5;
      else if (move.type === 'fold') weight = plan === 'fold' ? 1 : 0;
      else if (move.type === 'call') weight = plan === 'call' ? 1 : plan === 'raise' ? 0.6 : 0.05;
      else continue;
      out.push({ move, weight, note });
    }
    if (raise) out.push({ move: raise, weight: plan === 'raise' ? 1 : 0, note });
    return out;
  }

  const rivals = state.seats.filter((s) => !s.folded && s !== seat).length;
  // Deterministic per decision, so the same spot gets the same estimate.
  let seed = pot * 31 + state.turn;
  for (const c of [...seat.hand, ...state.board]) for (const ch of c.id) seed = (Math.imul(seed, 33) + ch.charCodeAt(0)) >>> 0;
  const equity = estimateEquity(seat.hand, state.board, rivals, H.postflop.samples, new Rng(seed));
  // Fold equity grows with the bet (nobody folds to a min-bet into a big pot) and shrinks when
  // the opponent has just shown strength by betting.
  const foldEquity = (theirCall: number) =>
    (H.postflop.foldEquity * Math.min(1, theirCall / Math.max(pot, 1)) * (owes > 0 ? H.postflop.reraiseFoldFactor : 1)) / rivals;
  // Equity against the hands that bet this much, or call this much: stronger than random.
  const against = (bet: number) => equity * (1 - H.postflop.rangePenalty * Math.min(1, bet / Math.max(pot, 1)));
  const facing = against(owes);
  const evRaise = (to: number) => {
    const add = to - seat.committed;
    const theirCall = to - state.currentBet;
    const eq = against(theirCall) * (facing / Math.max(equity, 1e-9));
    const fe = foldEquity(theirCall);
    return fe * pot + (1 - fe) * (eq * (pot + add + theirCall) - add);
  };
  const note = `equity ${(equity * 100).toFixed(0)}% vs ${rivals}`;
  const out: WeightedMove<PokerMove>[] = [];
  for (const move of legal) {
    let ev: number;
    if (move.type === 'fold') ev = 0;
    else if (move.type === 'check') ev = equity * pot;
    else if (move.type === 'call') ev = facing * (pot + owes) - owes - H.postflop.callMargin * (pot + owes);
    else if (owes > 0 && facing < H.postflop.reraiseEquityAbove) continue; // no re-raising with marginal hands
    else if (move.type === 'raise') ev = evRaise(move.to);
    else ev = evRaise(max);
    out.push({ move, weight: ev / bb, note });
  }
  const preferred = raiseTo((state.currentBet || 0) + H.postflop.betSizePotFraction * (pot + owes));
  if ((owes === 0 || facing >= H.postflop.reraiseEquityAbove) && preferred?.type === 'raise' && !out.some((c) => c.move.type === 'raise' && c.move.to === (preferred as { to: number }).to)) {
    out.push({ move: preferred, weight: evRaise(preferred.to) / bb, note });
  }
  return out;
}

const without = (cards: readonly Card[], card: Card) => cards.filter((c) => c !== card);

function looseCards(hand: readonly Card[], deadwood: Card[] | undefined): readonly Card[] {
  return deadwood ?? hand;
}

/** Keep-weight of `card`'s links to the other loose, natural cards. */
function links(card: Card, loose: readonly Card[], wildRank: number | null): number {
  if (isJoker(card, wildRank)) return 0;
  const L = RUMMY_HEURISTICS.links;
  let total = 0;
  for (const other of loose) {
    if (other === card || other.id === card.id || isJoker(other, wildRank)) continue;
    if (other.suit === card.suit) {
      const gap = Math.min(Math.abs(other.rank - card.rank), aceHighGap(card, other));
      if (gap === 1) total += L.adjacent;
      else if (gap === 2) total += L.gapOne;
    } else if (other.rank === card.rank) {
      total += L.sameRank;
    }
  }
  return total;
}

function aceHighGap(a: Card, b: Card): number {
  const high = (c: Card) => (c.rank === ACE ? 14 : c.rank);
  return Math.abs(high(a) - high(b));
}
