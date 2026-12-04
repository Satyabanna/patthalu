import { Card, createDeck } from '../core/Card';
import { Rng } from '../core/Rng';
import { checkMoveShape, GameRules, invalid, ok, PlayerId, ValidationResult } from '../core/RulesInterface';
import { bestHand, compareHands, describePokerHand } from './PokerHands';

/** `to` is the player's total wager for this street (a bet when nobody has bet yet). */
export type PokerMove = { type: 'fold' } | { type: 'check' } | { type: 'call' } | { type: 'raise'; to: number } | { type: 'allin' };

export interface PokerOptions {
  smallBlind: number;
  bigBlind: number;
  startingStack: number;
  /** Per-seat stacks (in player order) to carry a session from hand to hand; overrides startingStack. */
  stacks?: number[];
  /** Index of the button seat in the player order. */
  button: number;
}

export const DEFAULT_POKER_OPTIONS: PokerOptions = { smallBlind: 5, bigBlind: 10, startingStack: 1000, button: 0 };

export type Street = 'preflop' | 'flop' | 'turn' | 'river' | 'finished';

export interface PokerSeat {
  readonly id: PlayerId;
  hand: Card[];
  stack: number;
  /** Stack at the start of the hand, for net scores. */
  start: number;
  /** Chips put in on the current street. */
  committed: number;
  /** Chips put in this hand. */
  total: number;
  folded: boolean;
  allIn: boolean;
  /** Has acted since the last full raise. */
  acted: boolean;
  /** The bet this player last faced when acting, to tell whether a short all-in reopened raising. */
  facedBet: number;
}

export interface PotResult {
  amount: number;
  eligible: PlayerId[];
  winners: PlayerId[];
}

export interface PokerResult {
  how: 'fold' | 'showdown';
  pots: PotResult[];
  /** Uncalled chips handed back (not winnings). */
  returned: Record<PlayerId, number>;
  /** Net chips for the hand; higher is better and they sum to 0. */
  scores: Record<PlayerId, number>;
  /** Hole cards shown at showdown. */
  revealed: Record<PlayerId, string[]>;
  /** Best five and its name, for every player at showdown. */
  best: Record<PlayerId, { label: string; cards: string[] }>;
}

export interface PokerState {
  seats: PokerSeat[];
  /** Undealt cards; last element is the top. */
  deck: Card[];
  board: Card[];
  burned: Card[];
  button: number;
  street: Street;
  turn: number;
  /** Highest total wager on this street. */
  currentBet: number;
  /** Size of the last full bet or raise increment this street (rulebook p. 25). */
  minRaise: number;
  bigBlind: number;
  smallBlind: number;
  result: PokerResult | null;
}

/**
 * No-Limit Texas Hold'em as in the rulebook (pp. 22-26): blinds 5/10, two hole cards, flop, turn
 * and river with a burn before each, no-limit betting with full-raise minimums, short all-ins
 * that do not reopen raising, side pots, and best-five showdowns with odd chips going clockwise
 * from the button. One GameEngine game is one hand; pass `stacks` and `button` to run a session.
 */
export class PokerRules implements GameRules<PokerState, PokerMove> {
  readonly id = 'holdem';
  readonly name = "Texas Hold'em";
  readonly scoring = 'higher-wins';
  readonly minPlayers = 2;
  readonly maxPlayers = 9;
  readonly options: PokerOptions;

  constructor(options: Partial<PokerOptions> = {}) {
    this.options = { ...DEFAULT_POKER_OPTIONS, ...options };
  }

  setup(playerIds: readonly PlayerId[], rng: Rng): PokerState {
    const { smallBlind, bigBlind, startingStack, stacks } = this.options;
    const seats: PokerSeat[] = playerIds.map((id, i) => {
      const stack = stacks?.[i] ?? startingStack;
      if (!(stack > 0)) throw new Error(`${id} has no chips; leave busted players out of the hand`);
      return { id, hand: [], stack, start: stack, committed: 0, total: 0, folded: false, allIn: false, acted: false, facedBet: 0 };
    });
    const n = seats.length;
    const button = ((this.options.button % n) + n) % n;
    const state: PokerState = {
      seats,
      deck: rng.shuffle(createDeck()),
      board: [],
      burned: [],
      button,
      street: 'preflop',
      turn: 0,
      currentBet: 0,
      minRaise: bigBlind,
      bigBlind,
      smallBlind,
      result: null,
    };
    // Two cards each, one at a time, starting left of the button.
    for (let round = 0; round < 2; round++) for (let i = 1; i <= n; i++) seats[(button + i) % n].hand.push(state.deck.pop()!);
    // Heads-up the button posts the small blind and acts first preflop (p. 22).
    const sb = n === 2 ? button : (button + 1) % n;
    const bb = (sb + 1) % n;
    pay(seats[sb], smallBlind);
    pay(seats[bb], bigBlind);
    state.currentBet = Math.max(seats[sb].committed, seats[bb].committed);
    state.turn = bb;
    advance(state, bb);
    return state;
  }

  currentPlayer(state: PokerState): PlayerId | null {
    return state.street === 'finished' ? null : state.seats[state.turn].id;
  }

  owes(state: PokerState, seat: PokerSeat): number {
    return Math.max(0, state.currentBet - seat.committed);
  }

  /** Lowest legal `to` for a bet or raise, and the most this player can put in this street. */
  raiseRange(state: PokerState, seat: PokerSeat): { min: number; max: number } {
    const min = state.currentBet === 0 ? state.bigBlind : state.currentBet + state.minRaise;
    return { min, max: seat.committed + seat.stack };
  }

  /** A full raise reopens raising; a short all-in only does so for players who haven't acted. */
  mayRaise(state: PokerState, seat: PokerSeat): boolean {
    const othersCanAct = state.seats.some((s) => s !== seat && !s.folded && !s.allIn);
    return othersCanAct && (!seat.acted || state.currentBet - seat.facedBet >= state.minRaise);
  }

  isValidMove(state: PokerState, playerId: PlayerId, move: PokerMove): ValidationResult {
    const shape = checkMoveShape(move, { fold: [], check: [], call: [], raise: ['to'], allin: [] });
    if (!shape.ok) return shape;
    if (state.street === 'finished') return invalid('The hand is over');
    const seat = state.seats[state.turn];
    if (seat.id !== playerId) return invalid(`It is ${seat.id}'s turn, not ${playerId}'s`);
    const owes = this.owes(state, seat);
    switch (move.type) {
      case 'fold':
        return owes > 0 ? ok : invalid('Nothing to call: check instead of folding');
      case 'check':
        return owes === 0 ? ok : invalid(`You owe ${owes}: call, raise or fold`);
      case 'call':
        return owes > 0 ? ok : invalid('Nothing to call: check instead');
      case 'allin':
        return seat.stack <= owes || this.mayRaise(state, seat) ? ok : invalid('Raising is not reopened: call or fold');
      case 'raise': {
        if (!Number.isInteger(move.to)) return invalid('A raise needs a whole-number total ("to")');
        if (!this.mayRaise(state, seat)) return invalid('Raising is not reopened: call or fold');
        const { min, max } = this.raiseRange(state, seat);
        if (move.to >= max) return invalid(`That is all your chips: go all-in (${max})`);
        if (move.to < min) return invalid(`The minimum ${state.currentBet === 0 ? 'bet' : 'raise'} is to ${min}`);
        return ok;
      }
    }
  }

  applyMove(state: PokerState, _playerId: PlayerId, move: PokerMove, rng: Rng): PokerState {
    void rng; // the deck was shuffled at setup; no randomness is needed after that
    const next = structuredClone(state);
    const seat = next.seats[next.turn];
    switch (move.type) {
      case 'fold':
        seat.folded = true;
        break;
      case 'check':
        markActed(next, seat);
        break;
      case 'call':
        pay(seat, this.owes(next, seat));
        markActed(next, seat);
        break;
      case 'raise':
        pay(seat, move.to - seat.committed);
        raiseTo(next, seat, move.to);
        break;
      case 'allin': {
        const to = seat.committed + seat.stack;
        pay(seat, seat.stack);
        if (to > next.currentBet) raiseTo(next, seat, to);
        else markActed(next, seat);
        break;
      }
    }
    advance(next, next.turn);
    return next;
  }

  legalMoves(state: PokerState, playerId: PlayerId): PokerMove[] {
    if (this.currentPlayer(state) !== playerId) return [];
    const seat = state.seats[state.turn];
    const pot = potSize(state);
    const owes = this.owes(state, seat);
    const { min, max } = this.raiseRange(state, seat);
    // A few useful sizes: minimum, half pot and pot (pot-sized raise = call, then raise by the new pot).
    const sizes = [min, state.currentBet + Math.round((pot + owes) / 2), state.currentBet + pot + owes];
    const raises = [...new Set(sizes.map((to) => Math.max(min, to)))].filter((to) => to < max).map((to): PokerMove => ({ type: 'raise', to }));
    const all: PokerMove[] = [{ type: 'fold' }, { type: 'check' }, { type: 'call' }, ...raises, { type: 'allin' }];
    return all.filter((m) => this.isValidMove(state, playerId, m).ok);
  }

  /** Basic play: continue with a pair or better (or a decent preflop hand), bet strong made hands, else check or fold. */
  fallbackMove(state: PokerState, playerId: PlayerId): PokerMove {
    const legal = this.legalMoves(state, playerId);
    if (legal.length === 0) throw new Error(`${playerId} has no legal move`);
    const seat = state.seats[state.turn];
    const find = (type: PokerMove['type']) => legal.find((m) => m.type === type);
    let strength: number;
    if (state.board.length === 0) {
      const [a, b] = seat.hand.map((c) => (c.rank === 1 ? 14 : c.rank));
      strength = a === b ? 2 : Math.max(a, b) >= 13 && Math.min(a, b) >= 10 ? 1 : 0;
    } else {
      const category = bestHand([...seat.hand, ...state.board]).category;
      strength = category === 'high-card' ? 0 : category === 'pair' ? 1 : 2;
    }
    // Raise strong hands once per street (no endless min-raise wars); after that just call.
    const unraised = state.currentBet === 0 || (state.board.length === 0 && state.currentBet === state.bigBlind);
    if (strength >= 2 && unraised) return legal.find((m) => m.type === 'raise') ?? find('call') ?? find('check') ?? legal[0];
    if (strength >= 2) return find('call') ?? find('check') ?? legal[0];
    if (strength === 1) return find('check') ?? find('call') ?? legal[0];
    return find('check') ?? find('fold') ?? legal[0];
  }

  isGameOver(state: PokerState): boolean {
    return state.street === 'finished';
  }

  calculateScore(state: PokerState): Record<PlayerId, number> {
    return state.result?.scores ?? Object.fromEntries(state.seats.map((s) => [s.id, -s.total]));
  }

  playerView(state: PokerState, playerId: PlayerId): Record<string, unknown> {
    const me = state.seats.find((s) => s.id === playerId);
    const myTurn = me !== undefined && this.currentPlayer(state) === playerId;
    return {
      street: state.street,
      currentPlayer: this.currentPlayer(state),
      board: state.board.map((c) => c.id),
      pot: potSize(state),
      currentBet: state.currentBet,
      blinds: [state.smallBlind, state.bigBlind],
      button: state.seats[state.button].id,
      you: me && {
        hand: me.hand.map((c) => c.id),
        stack: me.stack,
        committedThisStreet: me.committed,
        toCall: this.owes(state, me),
        ...(myTurn && this.mayRaise(state, me) ? { raiseTo: this.raiseRange(state, me) } : {}),
        bestHand: state.board.length >= 3 ? describePokerHand(bestHand([...me.hand, ...state.board])) : null,
      },
      players: state.seats.map((s) => ({ id: s.id, stack: s.stack, committedThisStreet: s.committed, folded: s.folded, allIn: s.allIn })),
      result: state.result,
    };
  }

  allCards(state: PokerState): Card[] {
    return [...state.deck, ...state.board, ...state.burned, ...state.seats.flatMap((s) => s.hand)];
  }

  /** Other players' hole cards until shown at showdown; the deck and burned cards always. */
  hiddenFrom(state: PokerState, playerId: PlayerId): string[] {
    const shown = state.result?.revealed ?? {};
    const holes = state.seats.filter((s) => s.id !== playerId && !(s.id in shown)).flatMap((s) => s.hand);
    return [...holes, ...state.deck, ...state.burned].map((c) => c.id);
  }
}

function pay(seat: PokerSeat, amount: number): void {
  const paid = Math.min(amount, seat.stack);
  seat.stack -= paid;
  seat.committed += paid;
  seat.total += paid;
  if (seat.stack === 0) seat.allIn = true;
}

function markActed(state: PokerState, seat: PokerSeat): void {
  seat.acted = true;
  seat.facedBet = state.currentBet;
}

/** A full raise (increment >= minRaise) resets everyone's action; a short all-in raise does not. */
function raiseTo(state: PokerState, seat: PokerSeat, to: number): void {
  const increment = to - state.currentBet;
  if (increment >= state.minRaise) {
    state.minRaise = increment;
    for (const s of state.seats) if (s !== seat) s.acted = false;
  }
  state.currentBet = to;
  markActed(state, seat);
}

function potSize(state: PokerState): number {
  return state.seats.reduce((sum, s) => sum + s.total, 0);
}

const canAct = (s: PokerSeat) => !s.folded && !s.allIn;
const needsAction = (state: PokerState, s: PokerSeat) => canAct(s) && (!s.acted || s.committed < state.currentBet);

/** After a move: hand to the next player, or close the street, run out the board, settle. */
function advance(state: PokerState, from: number): void {
  const n = state.seats.length;
  const live = state.seats.filter((s) => !s.folded);
  if (live.length === 1) return settle(state, 'fold');

  for (let i = 1; i <= n; i++) {
    const idx = (from + i) % n;
    if (needsAction(state, state.seats[idx])) {
      state.turn = idx;
      return;
    }
  }

  // Street complete. With at most one player still able to bet, deal everything out.
  if (state.street === 'river' || live.filter(canAct).length <= 1) {
    while (state.board.length < 5) dealStreet(state);
    return settle(state, 'showdown');
  }
  dealStreet(state);
  for (const s of state.seats) {
    s.committed = 0;
    s.acted = false;
    s.facedBet = 0;
  }
  state.currentBet = 0;
  state.minRaise = state.bigBlind;
  // Postflop the first active player left of the button acts (heads-up that is the big blind).
  advance(state, state.button);
}

function dealStreet(state: PokerState): void {
  state.burned.push(state.deck.pop()!);
  const count = state.board.length === 0 ? 3 : 1;
  for (let i = 0; i < count; i++) state.board.push(state.deck.pop()!);
  state.street = state.board.length === 3 ? 'flop' : state.board.length === 4 ? 'turn' : 'river';
}

/** Layered pots from each player's total, uncalled excess returned, ties split with odd chips clockwise from the button. */
function settle(state: PokerState, how: PokerResult['how']): void {
  const n = state.seats.length;
  const order = Array.from({ length: n }, (_, i) => state.seats[(state.button + 1 + i) % n]);
  const live = state.seats.filter((s) => !s.folded);
  // Hands are only evaluated at a showdown (a fold can end the hand before any board card).
  const hands = new Map(how === 'showdown' ? live.map((s) => [s.id, bestHand([...s.hand, ...state.board])] as const) : []);
  const winnings: Record<PlayerId, number> = Object.fromEntries(state.seats.map((s) => [s.id, 0]));
  const returned: Record<PlayerId, number> = {};
  const pots: PotResult[] = [];

  const levels = [...new Set(state.seats.map((s) => s.total).filter((t) => t > 0))].sort((a, b) => a - b);
  let prev = 0;
  for (const level of levels) {
    const contributors = state.seats.filter((s) => s.total >= level);
    const amount = (level - prev) * contributors.length;
    prev = level;
    if (contributors.length === 1) {
      // Nobody matched this layer: it goes back, it is not won.
      returned[contributors[0].id] = (returned[contributors[0].id] ?? 0) + amount;
      winnings[contributors[0].id] += amount;
      continue;
    }
    const eligible = contributors.filter((s) => !s.folded).map((s) => s.id);
    const last = pots.at(-1);
    if (last && last.eligible.join() === eligible.join()) last.amount += amount;
    else pots.push({ amount, eligible, winners: [] });
  }

  for (const pot of pots) {
    // Live players always reach the top layers (you only fold when facing a bigger bet), but be safe.
    if (how === 'fold' || pot.eligible.length === 0) {
      pot.winners = [live[0].id];
    } else {
      const best = pot.eligible.reduce((a, b) => (compareHands(hands.get(b)!, hands.get(a)!) > 0 ? b : a));
      pot.winners = order.map((s) => s.id).filter((id) => pot.eligible.includes(id) && compareHands(hands.get(id)!, hands.get(best)!) === 0);
    }
    const share = Math.floor(pot.amount / pot.winners.length);
    pot.winners.forEach((id, i) => (winnings[id] += share + (i < pot.amount - share * pot.winners.length ? 1 : 0)));
  }

  for (const s of state.seats) s.stack += winnings[s.id];
  state.street = 'finished';
  state.result = {
    how,
    pots,
    returned,
    scores: Object.fromEntries(state.seats.map((s) => [s.id, s.stack - s.start])),
    revealed: how === 'showdown' ? Object.fromEntries(live.map((s) => [s.id, s.hand.map((c) => c.id)])) : {},
    best:
      how === 'showdown'
        ? Object.fromEntries(live.map((s) => [s.id, { label: describePokerHand(hands.get(s.id)!), cards: hands.get(s.id)!.cards.map((c) => c.id) }]))
        : {},
  };
}
