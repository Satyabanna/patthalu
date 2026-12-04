import { ACE, Card, isPrintedJoker } from '../core/Card';
import {
  cardsReserved,
  checkDraw,
  checkTurn,
  currentSeat,
  deal,
  drawCard,
  drawDiscardCards,
  drawDiscardHidden,
  DrawDiscardState,
  drawDiscardView,
  DrawSource,
  endTurn,
  findCards,
  finishRound,
  handsById,
  knownWildRank,
  removeCards,
  revealJokerIf,
  RoundResult,
} from '../core/DrawDiscard';
import { Rng } from '../core/Rng';
import { checkMoveShape, GameRules, invalid, ok, PlayerId, ValidationResult } from '../core/RulesInterface';
import { holdsRequirement, NO_REQUIREMENT, PURE_4_3_REQUIREMENT, search } from './RummyMelds';

export type LeastCountMove =
  | { type: 'show' }
  | { type: 'draw'; source: DrawSource }
  | { type: 'discard'; cardIds: string[] };

export interface LeastCountOptions {
  handSize: number;
  decks: number;
  printedJokers: number;
  /** Flip a cut card; every card of its rank is worth 0. */
  wildJoker: boolean;
  /** "Show" is only allowed with a hand scoring this or less. */
  showThreshold: number;
  /** Charged to a player who shows when someone else holds a lower hand. */
  wrongShowPenalty: number;
  /** A show that ties for the lowest score counts as valid (the caller wins the tie). */
  callerWinsTies: boolean;
  /** Allow discarding several cards of one rank in a turn. Off: exactly one card per turn. */
  multiDiscard: boolean;
  /** Once the hand holds a 4-card and a 3-card pure run, same-rank sets (jokers allowed) also score 0. */
  setsAfterPure: boolean;
  /** The wild joker starts face down; a player sees it once they hold a 4-card and a 3-card pure run. */
  closedJoker: boolean;
}

export const DEFAULT_LEAST_COUNT_OPTIONS: LeastCountOptions = {
  handSize: 13,
  decks: 2,
  printedJokers: 2,
  wildJoker: true,
  showThreshold: 10,
  wrongShowPenalty: 40,
  callerWinsTies: true,
  multiDiscard: false,
  setsAfterPure: true,
  closedJoker: false,
};

export interface ZeroGroup {
  kind: 'sequence' | 'set';
  cards: Card[];
}

export interface ScoreBreakdown {
  /** Points the hand counts for: the raw total minus every zero-scoring group. */
  score: number;
  zeroGroups: ZeroGroup[];
}

const RUNS: ReadonlySet<'pure-sequence' | 'set'> = new Set(['pure-sequence']);
const RUNS_AND_SETS: ReadonlySet<'pure-sequence' | 'set'> = new Set(['pure-sequence', 'set']);

/** The fallback only shows with a hand this small, since it can't see opponents' totals. */
const FALLBACK_SHOW_TOTAL = 3;

/**
 * Least Count: on your turn either "show" (end the round, claiming the lowest hand) or draw one
 * card and then discard one card (or, with multiDiscard, several cards of a single rank).
 *
 * Card points: A=10, 2-10 face value, J/Q/K=10, printed jokers and wild-rank cards 0.
 * A pure run (3+ consecutive same-suit cards, no jokers) scores 0. Once the hand holds two pure
 * runs, one of 4+ cards and one of 3+, same-rank sets of 3-4 (jokers allowed) score 0 too.
 */
export class LeastCountRules implements GameRules<DrawDiscardState, LeastCountMove> {
  readonly id = 'least-count';
  readonly name = 'Least Count';
  readonly scoring = 'lower-wins';
  readonly minPlayers = 2;
  readonly maxPlayers: number;
  readonly options: LeastCountOptions;

  constructor(options: Partial<LeastCountOptions> = {}) {
    this.options = { ...DEFAULT_LEAST_COUNT_OPTIONS, ...options };
    const { decks, printedJokers, handSize } = this.options;
    this.maxPlayers = Math.min(6, Math.floor((decks * 52 + printedJokers - cardsReserved(this.options)) / handSize));
  }

  cardValue(card: Card, wildRank: number | null): number {
    if (isPrintedJoker(card) || card.rank === wildRank) return 0;
    return card.rank === ACE ? 10 : Math.min(card.rank, 10);
  }

  /** Raw points of the cards, ignoring zero-scoring groups (e.g. what a discard sheds). */
  handTotal(cards: readonly Card[], wildRank: number | null): number {
    return cards.reduce((sum, c) => sum + this.cardValue(c, wildRank), 0);
  }

  /** What the hand counts for at a show. */
  handScore(hand: readonly Card[], wildRank: number | null): number {
    return this.scoreBreakdown(hand, wildRank).score;
  }

  /** The zero-scoring groups that lower the hand's score the most. */
  scoreBreakdown(hand: readonly Card[], wildRank: number | null): ScoreBreakdown {
    // Pure runs always count 0; sets only join them once the 4 + 3 pure runs are there.
    let best = search(hand, wildRank, NO_REQUIREMENT, RUNS);
    if (this.options.setsAfterPure) {
      const withSets = search(hand, wildRank, PURE_4_3_REQUIREMENT, RUNS_AND_SETS);
      if (withSets.best < best.best) best = withSets;
    }
    return {
      score: Math.floor(best.best / 16),
      zeroGroups: best.arrangement!.groups.map((g) => ({ kind: g.kind === 'set' ? 'set' : 'sequence', cards: g.cards })),
    };
  }

  /** True once the hand holds the 4-card and 3-card pure runs that let sets score 0. */
  setsUnlocked(hand: readonly Card[]): boolean {
    return holdsRequirement(hand, PURE_4_3_REQUIREMENT);
  }

  setup(playerIds: readonly PlayerId[], rng: Rng): DrawDiscardState {
    return deal(playerIds, rng, this.options);
  }

  currentPlayer(state: DrawDiscardState): PlayerId | null {
    return state.phase === 'finished' ? null : currentSeat(state).id;
  }

  isValidMove(state: DrawDiscardState, playerId: PlayerId, move: LeastCountMove): ValidationResult {
    const shape = checkMoveShape(move, { show: [], draw: ['source'], discard: ['cardIds'] });
    if (!shape.ok) return shape;
    switch (move.type) {
      case 'show': {
        const turn = checkTurn(state, playerId, 'draw');
        if (!turn.ok) return turn;
        const score = this.handScore(currentSeat(state).hand, state.wildRank);
        return score <= this.options.showThreshold
          ? ok
          : invalid(`Your hand scores ${score}; a show needs ${this.options.showThreshold} or less`);
      }
      case 'draw': {
        const turn = checkTurn(state, playerId, 'draw');
        return turn.ok ? checkDraw(state, move.source) : turn;
      }
      case 'discard': {
        const turn = checkTurn(state, playerId, 'discard');
        if (!turn.ok) return turn;
        const hand = currentSeat(state).hand;
        if (!Array.isArray(move.cardIds) || move.cardIds.length === 0) return invalid('Discard at least one card');
        const cards = findCards(hand, move.cardIds);
        if (!cards) return invalid('You can only discard cards you hold, each once');
        if (!this.options.multiDiscard && cards.length > 1) return invalid('Discard exactly one card');
        if (cards.some((c) => c.rank !== cards[0].rank)) return invalid('Discarded cards must all share one rank');
        if (cards.length >= hand.length) return invalid('You must keep at least one card');
        return ok;
      }
    }
  }

  applyMove(state: DrawDiscardState, playerId: PlayerId, move: LeastCountMove, rng: Rng): DrawDiscardState {
    const next = structuredClone(state);
    const seat = currentSeat(next);
    switch (move.type) {
      case 'show':
        finishRound(next, this.scoreShow(next, playerId));
        break;
      case 'draw':
        seat.hand.push(drawCard(next, move.source, rng));
        next.phase = 'discard';
        revealJokerIf(next, (hand) => this.setsUnlocked(hand));
        break;
      case 'discard':
        next.discardPile.push(...removeCards(seat, move.cardIds));
        revealJokerIf(next, (hand) => this.setsUnlocked(hand));
        endTurn(next);
        break;
    }
    return next;
  }

  /**
   * A show is valid if the declarer's score is the lowest (a tie counts for the caller unless
   * callerWinsTies is off): they score 0 and everyone else scores their hand. Otherwise the declarer takes the penalty and the lowest hand(s) score 0.
   */
  private scoreShow(state: DrawDiscardState, declaredBy: PlayerId): RoundResult {
    const scored = Object.fromEntries(state.seats.map((s) => [s.id, this.handScore(s.hand, state.wildRank)]));
    const lowestOther = Math.min(...state.seats.filter((s) => s.id !== declaredBy).map((s) => scored[s.id]));
    const valid = this.options.callerWinsTies ? scored[declaredBy] <= lowestOther : scored[declaredBy] < lowestOther;
    const scores: Record<PlayerId, number> = {};
    for (const { id } of state.seats) {
      if (id === declaredBy) scores[id] = valid ? 0 : this.options.wrongShowPenalty;
      else scores[id] = !valid && scored[id] === lowestOther ? 0 : scored[id];
    }
    return { declaredBy, valid, scores, details: { handScores: scored, hands: handsById(state) } };
  }

  legalMoves(state: DrawDiscardState, playerId: PlayerId): LeastCountMove[] {
    if (this.currentPlayer(state) !== playerId) return [];
    const candidates: LeastCountMove[] =
      state.phase === 'draw'
        ? [{ type: 'show' }, { type: 'draw', source: 'stock' }, { type: 'draw', source: 'discard' }]
        : (this.options.multiDiscard ? sameRankSubsets(currentSeat(state).hand) : currentSeat(state).hand.map((c) => [c])).map((cards) => ({
            type: 'discard',
            cardIds: cards.map((c) => c.id),
          }));
    return candidates.filter((m) => this.isValidMove(state, playerId, m).ok);
  }

  /** How much a discard lowers the hand's score (not just its raw points: breaking a run can cost). */
  scoreShed(hand: readonly Card[], cardIds: readonly string[], wildRank: number | null): number {
    return this.handScore(hand, wildRank) - this.handScore(hand.filter((c) => !cardIds.includes(c.id)), wildRank);
  }

  fallbackMove(state: DrawDiscardState, playerId: PlayerId): LeastCountMove {
    const moves = this.legalMoves(state, playerId);
    if (moves.length === 0) throw new Error(`${playerId} has no legal move`);
    // A closed joker the player hasn't seen yet can't guide them.
    const wildRank = knownWildRank(state, playerId);
    const hand = currentSeat(state).hand;

    if (state.phase === 'draw') {
      const show = moves.find((m) => m.type === 'show');
      if (show && this.handScore(hand, wildRank) <= FALLBACK_SHOW_TOTAL) return show;
      const top = state.discardPile.at(-1);
      const fromDiscard = moves.find((m) => m.type === 'draw' && m.source === 'discard');
      if (fromDiscard && top && this.cardValue(top, wildRank) <= 2) return fromDiscard;
      return moves.find((m) => m.type === 'draw' && m.source === 'stock') ?? moves[0];
    }

    // Lower the score as much as possible; on a tie, shed more cards.
    const shed = (m: LeastCountMove) => (m.type === 'discard' ? this.scoreShed(hand, m.cardIds, wildRank) * 100 + m.cardIds.length : -1);
    return moves.reduce((best, m) => (shed(m) > shed(best) ? m : best));
  }

  isGameOver(state: DrawDiscardState): boolean {
    return state.phase === 'finished';
  }

  calculateScore(state: DrawDiscardState): Record<PlayerId, number> {
    return state.result?.scores ?? Object.fromEntries(state.seats.map((s) => [s.id, this.handScore(s.hand, state.wildRank)]));
  }

  playerView(state: DrawDiscardState, playerId: PlayerId): Record<string, unknown> {
    const seat = state.seats.find((s) => s.id === playerId);
    const breakdown = seat ? this.scoreBreakdown(seat.hand, state.wildRank) : null;
    return {
      ...drawDiscardView(state, playerId),
      handScore: breakdown?.score ?? null,
      zeroGroups: breakdown?.zeroGroups.map((g) => ({ kind: g.kind, cards: g.cards.map((c) => c.id) })) ?? [],
      showThreshold: this.options.showThreshold,
    };
  }

  allCards(state: DrawDiscardState): Card[] {
    return drawDiscardCards(state);
  }

  hiddenFrom(state: DrawDiscardState, playerId: PlayerId): string[] {
    return drawDiscardHidden(state, playerId);
  }
}

/** Every non-empty group of same-rank cards in the hand. */
function sameRankSubsets(hand: readonly Card[]): Card[][] {
  const byRank = new Map<number, Card[]>();
  for (const card of hand) byRank.set(card.rank, [...(byRank.get(card.rank) ?? []), card]);
  const out: Card[][] = [];
  for (const group of byRank.values()) {
    for (let mask = 1; mask < 1 << group.length; mask++) {
      out.push(group.filter((_, i) => mask & (1 << i)));
    }
  }
  return out;
}
