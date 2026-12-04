import { ACE, Card, createDeck, isPrintedJoker, rankLabel } from './Card';
import { Rng } from './Rng';
import { invalid, ok, PlayerId, ValidationResult } from './RulesInterface';

/** Shared table mechanics for draw-and-discard games (Rummy, Least Count). */

export type DrawSource = 'stock' | 'discard';
export type DrawDiscardPhase = 'draw' | 'discard' | 'finished';

export interface Seat {
  readonly id: PlayerId;
  hand: Card[];
}

export interface RoundResult {
  declaredBy: PlayerId;
  /** False when the declaration/show failed and the declarer was penalised. */
  valid: boolean;
  /** Penalty points for the round; lower is better. */
  scores: Record<PlayerId, number>;
  details?: Record<string, unknown>;
}

export interface DrawDiscardState {
  seats: Seat[];
  /** Last element is the top of the stock. */
  stock: Card[];
  /** Last element is the face-up top card. */
  discardPile: Card[];
  turn: number;
  /** Completed turns this round (public; lets strategies notice a round dragging on). */
  turnsPlayed: number;
  phase: DrawDiscardPhase;
  /** Cut card that sets the wild rank; it stays out of play. */
  wildCard: Card | null;
  wildRank: number | null;
  /**
   * Closed joker: who may see the wild cut card (a player qualifies by holding the required pure
   * sequences, and keeps it). Null when the joker is open to everyone.
   */
  jokerSeenBy: PlayerId[] | null;
  result: RoundResult | null;
}

export interface DealOptions {
  handSize: number;
  decks: number;
  printedJokers: number;
  wildJoker: boolean;
  /** The wild cut card starts face down (see jokerSeenBy). */
  closedJoker?: boolean;
}

/** Cards needed beyond the hands: the wild cut card, the first discard and at least one stock card. */
export function cardsReserved(opts: DealOptions): number {
  return (opts.wildJoker ? 1 : 0) + 2;
}

export function deal(playerIds: readonly PlayerId[], rng: Rng, opts: DealOptions): DrawDiscardState {
  const stock = rng.shuffle(createDeck(opts));
  if (stock.length < playerIds.length * opts.handSize + cardsReserved(opts)) {
    throw new Error(`Not enough cards to deal ${opts.handSize} to ${playerIds.length} players`);
  }
  const seats: Seat[] = playerIds.map((id) => ({ id, hand: [] }));
  for (let round = 0; round < opts.handSize; round++) {
    for (const seat of seats) seat.hand.push(stock.pop()!);
  }
  let wildCard: Card | null = null;
  let wildRank: number | null = null;
  if (opts.wildJoker) {
    wildCard = stock.pop()!;
    // A printed joker as the cut card makes Aces wild.
    wildRank = isPrintedJoker(wildCard) ? ACE : wildCard.rank;
  }
  // The open card is never a joker: bury any joker at the bottom of the stock and turn another.
  let open = stock.pop()!;
  for (let tries = 0; isJoker(open, wildRank) && tries < stock.length; tries++) {
    stock.unshift(open);
    open = stock.pop()!;
  }
  const discardPile = [open];
  const jokerSeenBy = opts.wildJoker && opts.closedJoker ? [] : null;
  return { seats, stock, discardPile, turn: 0, turnsPlayed: 0, phase: 'draw', wildCard, wildRank, jokerSeenBy, result: null };
}

export function isJoker(card: Card, wildRank: number | null): boolean {
  return isPrintedJoker(card) || card.rank === wildRank;
}

export function currentSeat(state: DrawDiscardState): Seat {
  return state.seats[state.turn];
}

export function checkTurn(state: DrawDiscardState, playerId: PlayerId, phase: DrawDiscardPhase): ValidationResult {
  if (state.phase === 'finished') return invalid('The round is over');
  const seat = currentSeat(state);
  if (seat.id !== playerId) return invalid(`It is ${seat.id}'s turn, not ${playerId}'s`);
  if (state.phase !== phase) {
    return invalid(state.phase === 'draw' ? 'You must draw a card first' : 'You have already drawn; now discard');
  }
  return ok;
}

export function checkDraw(state: DrawDiscardState, source: DrawSource): ValidationResult {
  if (source === 'discard') return state.discardPile.length > 0 ? ok : invalid('The discard pile is empty');
  if (source === 'stock') {
    return state.stock.length > 0 || state.discardPile.length > 1 ? ok : invalid('No cards left to draw');
  }
  return invalid(`Unknown draw source: ${String(source)}`);
}

/** Mutates `state`. When the stock runs out, everything under the top discard is reshuffled into it. */
export function drawCard(state: DrawDiscardState, source: DrawSource, rng: Rng): Card {
  if (source === 'discard') return state.discardPile.pop()!;
  if (state.stock.length === 0) {
    const top = state.discardPile.pop()!;
    state.stock = rng.shuffle(state.discardPile);
    state.discardPile = [top];
  }
  return state.stock.pop()!;
}

/** The cards in `hand` with these ids, or null if any id is missing or repeated. */
export function findCards(hand: readonly Card[], ids: readonly string[]): Card[] | null {
  if (new Set(ids).size !== ids.length) return null;
  const cards = ids.map((id) => hand.find((c) => c.id === id));
  return cards.every((c) => c !== undefined) ? (cards as Card[]) : null;
}

/** Mutates `seat`; returns the removed cards in the order of `ids`. */
export function removeCards(seat: Seat, ids: readonly string[]): Card[] {
  const removed = findCards(seat.hand, ids)!;
  seat.hand = seat.hand.filter((c) => !ids.includes(c.id));
  return removed;
}

export function endTurn(state: DrawDiscardState): void {
  state.turn = (state.turn + 1) % state.seats.length;
  state.turnsPlayed++;
  state.phase = 'draw';
}

export function finishRound(state: DrawDiscardState, result: RoundResult): void {
  state.phase = 'finished';
  state.result = result;
}

export function drawDiscardCards(state: DrawDiscardState): Card[] {
  return [...state.stock, ...state.discardPile, ...state.seats.flatMap((s) => s.hand)];
}

/** Opponents' hands are hidden until the round ends (stock order is never shown to anyone). */
export function drawDiscardHidden(state: DrawDiscardState, playerId: PlayerId): string[] {
  if (state.phase === 'finished') return [];
  const hands = state.seats.filter((s) => s.id !== playerId).flatMap((s) => s.hand.map((c) => c.id));
  return canSeeJoker(state, playerId) || !state.wildCard ? hands : [...hands, state.wildCard.id];
}

export function canSeeJoker(state: DrawDiscardState, playerId: PlayerId): boolean {
  return !state.jokerSeenBy || state.phase === 'finished' || state.jokerSeenBy.includes(playerId);
}

/** The wild rank as this player knows it: null while a closed joker is still hidden from them. */
export function knownWildRank(state: DrawDiscardState, playerId: PlayerId): number | null {
  return canSeeJoker(state, playerId) ? state.wildRank : null;
}

/** Mutates `state`: with a closed joker, the current player sees it once `qualifies` holds for their hand. */
export function revealJokerIf(state: DrawDiscardState, qualifies: (hand: readonly Card[]) => boolean): void {
  if (!state.jokerSeenBy || state.phase === 'finished') return;
  const seat = currentSeat(state);
  if (!state.jokerSeenBy.includes(seat.id) && qualifies(seat.hand)) state.jokerSeenBy.push(seat.id);
}

export function handsById(state: DrawDiscardState): Record<PlayerId, string[]> {
  return Object.fromEntries(state.seats.map((s) => [s.id, s.hand.map((c) => c.id)]));
}

export function drawDiscardView(state: DrawDiscardState, playerId: PlayerId): Record<string, unknown> {
  const seat = state.seats.find((s) => s.id === playerId);
  return {
    phase: state.phase,
    currentPlayer: state.phase === 'finished' ? null : currentSeat(state).id,
    hand: seat ? seat.hand.map((c) => c.id) : [],
    opponents: state.seats.filter((s) => s.id !== playerId).map((s) => ({ id: s.id, cardCount: s.hand.length })),
    discardTop: state.discardPile.at(-1)?.id ?? null,
    stockCount: state.stock.length,
    wildCard: canSeeJoker(state, playerId) ? (state.wildCard?.id ?? null) : 'closed',
    wildRank: knownWildRank(state, playerId) === null ? null : rankLabel(state.wildRank!),
    result: state.result,
  };
}
