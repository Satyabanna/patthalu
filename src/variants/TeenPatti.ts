import { Card, createDeck } from '../core/Card';
import { Rng } from '../core/Rng';
import { checkMoveShape, GameRules, invalid, ok, PlayerId, ValidationResult } from '../core/RulesInterface';
import { CATEGORIES, compareHands, evaluateThreeCard } from './ThreeCardHands';

export type TeenPattiMove = { type: 'see' } | { type: 'chaal' } | { type: 'raise' } | { type: 'pack' } | { type: 'show' };

export interface TeenPattiOptions {
  /** Ante every player puts in before the deal; also the opening stake. */
  boot: number;
  /** Highest blind stake a raise may reach (seen players bet double the stake). */
  maxStake: number;
  /** When the pot reaches this, every remaining hand is shown and the best one wins. */
  potLimit: number;
}

export const DEFAULT_TEEN_PATTI_OPTIONS: TeenPattiOptions = { boot: 1, maxStake: 64, potLimit: 1024 };

export interface TeenPattiSeat {
  readonly id: PlayerId;
  hand: Card[];
  /** Has looked at their cards. Blind players bet half as much. */
  seen: boolean;
  packed: boolean;
  /** Chips put into the pot this round, boot included. */
  contributed: number;
  /** Betting actions taken (chaal/raise), for "stay blind for N rounds" strategies. */
  bets: number;
}

export interface TeenPattiResult {
  winners: PlayerId[];
  how: 'last-standing' | 'show' | 'pot-limit';
  /** Net chips for the round: winnings minus contributions. Higher is better; they sum to 0. */
  scores: Record<PlayerId, number>;
  /** Hands turned face up at the end. */
  revealed: Record<PlayerId, string[]>;
  showRequestedBy?: PlayerId;
}

export interface TeenPattiState {
  seats: TeenPattiSeat[];
  /** Undealt cards; never used, kept so every card stays accounted for. */
  stock: Card[];
  pot: number;
  /** Current blind stake: a blind chaal costs this, a seen chaal twice this. */
  stake: number;
  turn: number;
  phase: 'betting' | 'finished';
  result: TeenPattiResult | null;
}

export interface BetCosts {
  chaal: number;
  raise: number;
  show: number;
}

/**
 * 3-card game (Teen Patti). Everyone antes the boot and gets three cards face down. On your turn:
 * "see" your cards (doesn't end the turn), "chaal" (stay in), "raise" (double the stake, then
 * chaal), "pack" (fold), or with only two players left, "show". Blind players pay the stake,
 * seen players double it. The last player in, the show winner, or the best hand when the pot
 * limit is hit takes the pot. On a show tie, the player who asked for the show loses.
 * Not yet supported: side shows.
 */
export class TeenPattiRules implements GameRules<TeenPattiState, TeenPattiMove> {
  readonly id = 'teen-patti';
  readonly name = '3-Card (Teen Patti)';
  readonly scoring = 'higher-wins';
  readonly minPlayers = 2;
  readonly maxPlayers = 6;
  readonly options: TeenPattiOptions;

  constructor(options: Partial<TeenPattiOptions> = {}) {
    this.options = { ...DEFAULT_TEEN_PATTI_OPTIONS, ...options };
  }

  costs(seat: Pick<TeenPattiSeat, 'seen'>, stake: number): BetCosts {
    const factor = seat.seen ? 2 : 1;
    return { chaal: stake * factor, raise: stake * 2 * factor, show: stake * factor };
  }

  setup(playerIds: readonly PlayerId[], rng: Rng): TeenPattiState {
    const stock = rng.shuffle(createDeck());
    const seats: TeenPattiSeat[] = playerIds.map((id) => ({ id, hand: [], seen: false, packed: false, contributed: this.options.boot, bets: 0 }));
    for (let round = 0; round < 3; round++) for (const seat of seats) seat.hand.push(stock.pop()!);
    const { boot } = this.options;
    return { seats, stock, pot: boot * seats.length, stake: boot, turn: 0, phase: 'betting', result: null };
  }

  currentPlayer(state: TeenPattiState): PlayerId | null {
    return state.phase === 'finished' ? null : state.seats[state.turn].id;
  }

  isValidMove(state: TeenPattiState, playerId: PlayerId, move: TeenPattiMove): ValidationResult {
    const shape = checkMoveShape(move, { see: [], chaal: [], raise: [], pack: [], show: [] });
    if (!shape.ok) return shape;
    if (state.phase === 'finished') return invalid('The round is over');
    const seat = state.seats[state.turn];
    if (seat.id !== playerId) return invalid(`It is ${seat.id}'s turn, not ${playerId}'s`);
    switch (move.type) {
      case 'see':
        return seat.seen ? invalid('You have already seen your cards') : ok;
      case 'raise':
        return state.stake * 2 <= this.options.maxStake ? ok : invalid(`The stake is already at the limit (${this.options.maxStake})`);
      case 'show':
        return active(state).length === 2 ? ok : invalid('A show is only allowed when two players are left');
      case 'chaal':
      case 'pack':
        return ok;
    }
  }

  applyMove(state: TeenPattiState, _playerId: PlayerId, move: TeenPattiMove): TeenPattiState {
    const next = structuredClone(state);
    const seat = next.seats[next.turn];
    switch (move.type) {
      case 'see':
        seat.seen = true; // still this player's turn
        break;
      case 'chaal':
        this.bet(next, seat, this.costs(seat, next.stake).chaal);
        break;
      case 'raise':
        next.stake *= 2;
        this.bet(next, seat, this.costs(seat, next.stake).chaal);
        break;
      case 'pack': {
        seat.packed = true;
        const left = active(next);
        if (left.length === 1) finish(next, [left[0].id], 'last-standing', []);
        else advance(next);
        break;
      }
      case 'show': {
        pay(next, seat, this.costs(seat, next.stake).show);
        const other = active(next).find((s) => s.id !== seat.id)!;
        // On a tie, whoever asked for the show loses.
        const winner = compareHands(evaluateThreeCard(seat.hand), evaluateThreeCard(other.hand)) > 0 ? seat : other;
        finish(next, [winner.id], 'show', [seat, other], seat.id);
        break;
      }
    }
    return next;
  }

  private bet(state: TeenPattiState, seat: TeenPattiSeat, amount: number): void {
    pay(state, seat, amount);
    seat.bets++;
    if (state.pot >= this.options.potLimit) {
      // Pot limit: every remaining hand is shown; the best (or tied best) splits the pot.
      const left = active(state);
      const best = left.reduce((a, b) => (compareHands(evaluateThreeCard(b.hand), evaluateThreeCard(a.hand)) > 0 ? b : a));
      const winners = left.filter((s) => compareHands(evaluateThreeCard(s.hand), evaluateThreeCard(best.hand)) === 0);
      finish(state, winners.map((s) => s.id), 'pot-limit', left);
    } else {
      advance(state);
    }
  }

  legalMoves(state: TeenPattiState, playerId: PlayerId): TeenPattiMove[] {
    if (this.currentPlayer(state) !== playerId) return [];
    const all: TeenPattiMove[] = [{ type: 'see' }, { type: 'chaal' }, { type: 'raise' }, { type: 'show' }, { type: 'pack' }];
    return all.filter((m) => this.isValidMove(state, playerId, m).ok);
  }

  /** Blind for one bet, then look; stay in with a pair or better (show it when heads-up), else pack. */
  fallbackMove(state: TeenPattiState, playerId: PlayerId): TeenPattiMove {
    const legal = this.legalMoves(state, playerId);
    if (legal.length === 0) throw new Error(`${playerId} has no legal move`);
    const seat = state.seats[state.turn];
    if (!seat.seen) return seat.bets < 1 ? { type: 'chaal' } : { type: 'see' };
    const strong = CATEGORIES.indexOf(evaluateThreeCard(seat.hand).category) >= CATEGORIES.indexOf('pair');
    if (!strong) return { type: 'pack' };
    return legal.some((m) => m.type === 'show') ? { type: 'show' } : { type: 'chaal' };
  }

  isGameOver(state: TeenPattiState): boolean {
    return state.phase === 'finished';
  }

  calculateScore(state: TeenPattiState): Record<PlayerId, number> {
    return state.result?.scores ?? Object.fromEntries(state.seats.map((s) => [s.id, -s.contributed]));
  }

  playerView(state: TeenPattiState, playerId: PlayerId): Record<string, unknown> {
    const me = state.seats.find((s) => s.id === playerId);
    const ownVisible = me && (me.seen || state.phase === 'finished');
    return {
      phase: state.phase,
      currentPlayer: this.currentPlayer(state),
      pot: state.pot,
      stake: state.stake,
      potLimit: this.options.potLimit,
      maxStake: this.options.maxStake,
      you: me && {
        seen: me.seen,
        packed: me.packed,
        contributed: me.contributed,
        hand: ownVisible ? me.hand.map((c) => c.id) : null,
        hand_rank: ownVisible ? evaluateThreeCard(me.hand).category : null,
        costs: this.costs(me, state.stake),
      },
      players: state.seats.map((s) => ({ id: s.id, seen: s.seen, packed: s.packed, contributed: s.contributed })),
      result: state.result,
    };
  }

  allCards(state: TeenPattiState): Card[] {
    return [...state.stock, ...state.seats.flatMap((s) => s.hand)];
  }

  /** Others' hands until revealed at the end; your own while you are still blind. */
  hiddenFrom(state: TeenPattiState, playerId: PlayerId): string[] {
    return state.seats
      .filter((s) => {
        if (state.result) return s.id !== playerId && !(s.id in state.result.revealed);
        return s.id !== playerId || !s.seen;
      })
      .flatMap((s) => s.hand.map((c) => c.id));
  }
}

function active(state: TeenPattiState): TeenPattiSeat[] {
  return state.seats.filter((s) => !s.packed);
}

function pay(state: TeenPattiState, seat: TeenPattiSeat, amount: number): void {
  seat.contributed += amount;
  state.pot += amount;
}

function advance(state: TeenPattiState): void {
  do state.turn = (state.turn + 1) % state.seats.length;
  while (state.seats[state.turn].packed);
}

function finish(state: TeenPattiState, winners: PlayerId[], how: TeenPattiResult['how'], shown: TeenPattiSeat[], showRequestedBy?: PlayerId): void {
  const share = Math.floor(state.pot / winners.length);
  const remainder = state.pot - share * winners.length;
  const scores: Record<PlayerId, number> = {};
  for (const seat of state.seats) {
    const won = winners.includes(seat.id) ? share + (seat.id === winners[0] ? remainder : 0) : 0;
    scores[seat.id] = won - seat.contributed;
  }
  state.phase = 'finished';
  state.result = {
    winners,
    how,
    scores,
    revealed: Object.fromEntries(shown.map((s) => [s.id, s.hand.map((c) => c.id)])),
    ...(showRequestedBy ? { showRequestedBy } : {}),
  };
}
