import { Card } from '../core/Card';
import {
  cardsReserved,
  checkDraw,
  checkTurn,
  currentSeat,
  deal,
  DealOptions,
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
  isJoker,
  knownWildRank,
  removeCards,
  revealJokerIf,
  RoundResult,
} from '../core/DrawDiscard';
import { Rng } from '../core/Rng';
import { checkMoveShape, GameRules, invalid, ok, PlayerId, ValidationResult } from '../core/RulesInterface';
import { analyzeHand, CLASSIC_REQUIREMENT, HandAnalysis, holdsRequirement, MeldRequirement, PURE_4_3_REQUIREMENT, rummyCardPoints } from './RummyMelds';

export type RummyMove =
  | { type: 'draw'; source: DrawSource }
  | { type: 'discard'; cardId: string }
  /** Discard `cardId` and lay down the remaining 13 cards as a finished hand. */
  | { type: 'declare'; cardId: string };

export interface RummyOptions {
  decks: number;
  printedJokers: number;
  /** Cap on the points a losing hand can be charged. */
  maxPoints: number;
  wrongDeclarationPenalty: number;
  /** classic: 2 sequences, one pure. pure-4-3: two pure sequences (4+ and 3+ cards), the rest any melds. */
  declareRule: 'classic' | 'pure-4-3';
  /** The wild joker starts face down; a player sees it once they hold a 4-card and a 3-card pure sequence. */
  closedJoker: boolean;
}

/** Holding these unlocks a closed joker (both games). */
export const JOKER_REVEAL_REQUIREMENT = PURE_4_3_REQUIREMENT;

export const DEFAULT_RUMMY_OPTIONS: RummyOptions = {
  decks: 2,
  printedJokers: 2,
  maxPoints: 80,
  wrongDeclarationPenalty: 80,
  declareRule: 'classic',
  closedJoker: false,
};

const HAND_SIZE = 13;

/**
 * 13-card Indian Rummy (points format). Draw from the stock or discard pile, then discard or
 * declare. A declaration needs every card grouped, with 2+ sequences of which one is pure.
 */
export class RummyRules implements GameRules<DrawDiscardState, RummyMove> {
  readonly id = 'rummy-13';
  readonly name = '13-Card Rummy';
  readonly scoring = 'lower-wins';
  readonly minPlayers = 2;
  readonly maxPlayers: number;
  readonly options: RummyOptions;
  private readonly dealOptions: DealOptions;

  constructor(options: Partial<RummyOptions> = {}) {
    this.options = { ...DEFAULT_RUMMY_OPTIONS, ...options };
    const { decks, printedJokers } = this.options;
    this.dealOptions = { handSize: HAND_SIZE, decks, printedJokers, wildJoker: true, closedJoker: this.options.closedJoker };
    const fit = Math.floor((decks * 52 + printedJokers - cardsReserved(this.dealOptions)) / HAND_SIZE);
    this.maxPlayers = Math.min(6, fit);
  }

  /** What a declaration must contain under this table's rule. */
  get requirement(): MeldRequirement {
    return this.options.declareRule === 'pure-4-3' ? PURE_4_3_REQUIREMENT : CLASSIC_REQUIREMENT;
  }

  /** The hand under this table's declaration rule. */
  analyze(hand: readonly Card[], wildRank: number | null): HandAnalysis {
    return analyzeHand(hand, wildRank, this.requirement);
  }

  setup(playerIds: readonly PlayerId[], rng: Rng): DrawDiscardState {
    return deal(playerIds, rng, this.dealOptions);
  }

  currentPlayer(state: DrawDiscardState): PlayerId | null {
    return state.phase === 'finished' ? null : currentSeat(state).id;
  }

  isValidMove(state: DrawDiscardState, playerId: PlayerId, move: RummyMove): ValidationResult {
    const shape = checkMoveShape(move, { draw: ['source'], discard: ['cardId'], declare: ['cardId'] });
    if (!shape.ok) return shape;
    switch (move.type) {
      case 'draw': {
        const turn = checkTurn(state, playerId, 'draw');
        if (!turn.ok) return turn;
        const draw = checkDraw(state, move.source);
        if (!draw.ok) return draw;
        const top = state.discardPile.at(-1);
        if (move.source === 'discard' && top && isJoker(top, state.wildRank)) {
          return invalid('Jokers cannot be picked from the discard pile');
        }
        return ok;
      }
      case 'discard':
      case 'declare': {
        const turn = checkTurn(state, playerId, 'discard');
        if (!turn.ok) return turn;
        return findCards(currentSeat(state).hand, [move.cardId]) ? ok : invalid('You can only discard a card you hold');
      }
      default:
        return invalid(`Unknown move: ${JSON.stringify(move)}`);
    }
  }

  applyMove(state: DrawDiscardState, playerId: PlayerId, move: RummyMove, rng: Rng): DrawDiscardState {
    const next = structuredClone(state);
    const seat = currentSeat(next);
    switch (move.type) {
      case 'draw':
        seat.hand.push(drawCard(next, move.source, rng));
        next.phase = 'discard';
        revealJokerIf(next, (hand) => holdsRequirement(hand, JOKER_REVEAL_REQUIREMENT));
        break;
      case 'discard':
        next.discardPile.push(...removeCards(seat, [move.cardId]));
        revealJokerIf(next, (hand) => holdsRequirement(hand, JOKER_REVEAL_REQUIREMENT));
        endTurn(next);
        break;
      case 'declare':
        next.discardPile.push(...removeCards(seat, [move.cardId]));
        finishRound(next, this.scoreDeclaration(next, playerId));
        break;
    }
    return next;
  }

  /** A valid declaration scores 0 and charges everyone else their (capped) penalty; a wrong one charges the declarer. */
  private scoreDeclaration(state: DrawDiscardState, declaredBy: PlayerId): RoundResult {
    const declarer = this.analyze(currentSeat(state).hand, state.wildRank);
    const valid = declarer.canDeclare;
    const scores: Record<PlayerId, number> = {};
    for (const seat of state.seats) {
      if (seat.id === declaredBy) scores[seat.id] = valid ? 0 : this.options.wrongDeclarationPenalty;
      else scores[seat.id] = valid ? this.cappedPenalty(seat.hand, state.wildRank) : 0;
    }
    const groups = declarer.arrangement?.groups.map((g) => ({ kind: g.kind, cards: g.cards.map((c) => c.id) }));
    return { declaredBy, valid, scores, details: { declarerGroups: groups ?? null, hands: handsById(state) } };
  }

  private cappedPenalty(hand: readonly Card[], wildRank: number | null): number {
    return Math.min(this.options.maxPoints, this.analyze(hand, wildRank).penalty);
  }

  legalMoves(state: DrawDiscardState, playerId: PlayerId): RummyMove[] {
    if (this.currentPlayer(state) !== playerId) return [];
    const candidates: RummyMove[] =
      state.phase === 'draw'
        ? [
            { type: 'draw', source: 'stock' },
            { type: 'draw', source: 'discard' },
          ]
        : currentSeat(state).hand.flatMap((c): RummyMove[] => [
            { type: 'discard', cardId: c.id },
            { type: 'declare', cardId: c.id },
          ]);
    return candidates.filter((m) => this.isValidMove(state, playerId, m).ok);
  }

  /** Takes the discard only if it lowers the hand's penalty; discards whatever leaves the lowest penalty; declares when complete. */
  fallbackMove(state: DrawDiscardState, playerId: PlayerId): RummyMove {
    const moves = this.legalMoves(state, playerId);
    if (moves.length === 0) throw new Error(`${playerId} has no legal move`);
    // A closed joker the player hasn't seen yet can't guide them.
    const wildRank = knownWildRank(state, playerId);
    const hand = currentSeat(state).hand;
    const req = this.requirement;

    if (state.phase === 'draw') {
      const top = state.discardPile.at(-1);
      const fromDiscard = moves.find((m) => m.type === 'draw' && m.source === 'discard');
      if (fromDiscard && top && bestDiscard([...hand, top], wildRank, req).analysis.penalty < analyzeHand(hand, wildRank, req).penalty) {
        return fromDiscard;
      }
      return moves.find((m) => m.type === 'draw' && m.source === 'stock') ?? moves[0];
    }

    const { card, analysis } = bestDiscard(hand, wildRank, req);
    return { type: analysis.canDeclare ? 'declare' : 'discard', cardId: card.id };
  }

  isGameOver(state: DrawDiscardState): boolean {
    return state.phase === 'finished';
  }

  calculateScore(state: DrawDiscardState): Record<PlayerId, number> {
    return state.result?.scores ?? Object.fromEntries(state.seats.map((s) => [s.id, this.cappedPenalty(s.hand, state.wildRank)]));
  }

  playerView(state: DrawDiscardState, playerId: PlayerId): Record<string, unknown> {
    return { ...drawDiscardView(state, playerId), maxPoints: this.options.maxPoints, declareRule: this.options.declareRule };
  }

  allCards(state: DrawDiscardState): Card[] {
    return drawDiscardCards(state);
  }

  hiddenFrom(state: DrawDiscardState, playerId: PlayerId): string[] {
    return drawDiscardHidden(state, playerId);
  }
}

/** The card whose removal leaves the best hand: declarable first, then lowest penalty, then shedding the higher card. */
function bestDiscard(hand: readonly Card[], wildRank: number | null, requirement: MeldRequirement): { card: Card; analysis: HandAnalysis } {
  const rank = (a: HandAnalysis) => (a.canDeclare ? -1 : a.penalty);
  let best: { card: Card; analysis: HandAnalysis } | null = null;
  for (const card of hand) {
    const analysis = analyzeHand(
      hand.filter((c) => c !== card),
      wildRank,
      requirement,
    );
    if (
      !best ||
      rank(analysis) < rank(best.analysis) ||
      (rank(analysis) === rank(best.analysis) && rummyCardPoints(card, wildRank) > rummyCardPoints(best.card, wildRank))
    ) {
      best = { card, analysis };
    }
  }
  return best!;
}
