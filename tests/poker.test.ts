import { Rng } from '../src/core/Rng';
import { PokerMove, PokerRules, PokerState } from '../src/variants/Poker';
import { bestHand, compareHands, describePokerHand, estimateEquity, evaluateFive } from '../src/variants/PokerHands';
import { cards } from './helpers';

const rules = new PokerRules();
const rng = new Rng(1);
const five = (codes: string) => evaluateFive(cards(codes));
const best = (codes: string) => bestHand(cards(codes));

/** A hand mid-street with chosen hole cards, board and stacks; the deck is the rest of the pack. */
function table(
  holes: string[],
  opts: { board?: string; stacks?: number[]; button?: number; street?: PokerState['street'] } = {},
): PokerState {
  const state = new PokerRules({ stacks: opts.stacks, button: opts.button ?? 0 }).setup(
    holes.map((_, i) => `p${i + 1}`),
    new Rng(7),
  );
  // Replace the random deal with the requested cards, keeping all 52 cards accounted for.
  const wanted = [...holes.flatMap((h) => cards(h)), ...cards(opts.board ?? '')].map((c) => c.id);
  const pool = rules.allCards(state).filter((c) => !wanted.includes(c.id));
  state.seats.forEach((s, i) => (s.hand = cards(holes[i])));
  state.board = cards(opts.board ?? '');
  state.burned = [];
  state.deck = pool;
  if (opts.street) state.street = opts.street;
  return state;
}

/** Puts the hand at the start of a betting street with these chip totals already in (stacks reduced to match). */
function onStreet(state: PokerState, street: PokerState['street'], totals: number[], folded: boolean[] = []): PokerState {
  const n = state.seats.length;
  const seats = state.seats.map((x, i) => ({ ...x, start: 1000, stack: 1000 - totals[i], committed: 0, total: totals[i], acted: false, facedBet: 0, folded: folded[i] ?? false, allIn: false }));
  const first = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => (state.button + k) % n).find((i) => !seats[i].folded)!;
  return { ...state, seats, street, currentBet: 0, minRaise: state.bigBlind, turn: first };
}

const act = (state: PokerState, move: PokerMove) => {
  const player = rules.currentPlayer(state)!;
  expect(rules.isValidMove(state, player, move)).toEqual({ ok: true });
  return rules.applyMove(state, player, move, rng);
};

describe('hand ranking (rulebook p. 23-24)', () => {
  test('categories in order', () => {
    const ladder = ['AS JH 9D 6C 3S', 'JS JH AD 9C 4S', 'KS KH 4D 4C AS', '7S 7H 7D AC QD', '5C 6D 7S 8H 9C', 'AD JD 9D 6D 2D', '8S 8H 8D KC KD', 'QS QH QD QC 3S', '5H 6H 7H 8H 9H'];
    const cats = ladder.map((h) => five(h).category);
    expect(cats).toEqual(['high-card', 'pair', 'two-pair', 'three-of-a-kind', 'straight', 'flush', 'full-house', 'four-of-a-kind', 'straight-flush']);
    for (let i = 1; i < ladder.length; i++) expect(compareHands(five(ladder[i]), five(ladder[i - 1]))).toBeGreaterThan(0);
    expect(describePokerHand(five('10S JS QS KS AS'))).toBe('Royal flush');
  });

  test('A-2-3-4-5 is a five-high straight; Q-K-A-2-3 is not a straight', () => {
    expect(five('AC 2D 3S 4H 5C')).toEqual({ category: 'straight', ranks: [5] });
    expect(compareHands(five('2C 3D 4S 5H 6C'), five('AC 2D 3S 4H 5C'))).toBeGreaterThan(0);
    expect(five('QC KD AS 2H 3C').category).toBe('high-card');
  });

  test('the board plays: both use the ace-high straight and tie', () => {
    expect(compareHands(best('2D 2H AC KD QH JS 10C'), best('9S 8S AC KD QH JS 10C'))).toBe(0);
  });

  test('kickers decide a shared pair', () => {
    expect(compareHands(best('AH QD KC KD 9H 6S 2C'), best('AS JD KC KD 9H 6S 2C'))).toBeGreaterThan(0);
  });

  test('a higher pair wins between full houses with the same trips', () => {
    expect(compareHands(best('KD 3S 8C 8D 8H KS 2C'), best('2D 2H 8C 8D 8H KS 2C'))).toBeGreaterThan(0);
  });

  test('a flush compares all five cards; a held pair does not matter', () => {
    expect(compareHands(best('KH 9S AH JH 8H 3H 2C'), best('QH QC AH JH 8H 3H 2C'))).toBeGreaterThan(0);
  });

  test('equity estimates are sane', () => {
    const r = new Rng(3);
    expect(estimateEquity(cards('AS AH'), [], 1, 400, r)).toBeGreaterThan(0.75);
    expect(estimateEquity(cards('7C 2D'), [], 1, 400, r)).toBeLessThan(0.42);
    expect(estimateEquity(cards('AS KS'), cards('QS JS 10S'), 3, 50, r)).toBe(1);
  });
});

describe('blinds and action order (p. 22)', () => {
  test('three-handed: small and big blind left of the button; first to act is left of the big blind', () => {
    const s = rules.setup(['a', 'b', 'c'], new Rng(1));
    expect(s.seats.map((x) => x.committed)).toEqual([0, 5, 10]);
    expect(rules.currentPlayer(s)).toBe('a');
    expect(s.seats.every((x) => x.hand.length === 2)).toBe(true);
    expect(rules.allCards(s)).toHaveLength(52);
  });

  test('heads-up: the button posts the small blind, acts first preflop and last after the flop', () => {
    let s = rules.setup(['btn', 'bb'], new Rng(1));
    expect(s.seats.map((x) => x.committed)).toEqual([5, 10]);
    expect(rules.currentPlayer(s)).toBe('btn');
    s = act(s, { type: 'call' });
    expect(rules.currentPlayer(s)).toBe('bb'); // big blind keeps the option
    s = act(s, { type: 'check' });
    expect(s.street).toBe('flop');
    expect(s.board).toHaveLength(3);
    expect(s.burned).toHaveLength(1);
    expect(rules.currentPlayer(s)).toBe('bb');
  });

  test('the big blind may raise when everyone only called', () => {
    let s = rules.setup(['a', 'b', 'c'], new Rng(1));
    s = act(s, { type: 'call' });
    s = act(s, { type: 'call' });
    expect(rules.currentPlayer(s)).toBe('c');
    expect(rules.legalMoves(s, 'c').map((m) => m.type)).toEqual(expect.arrayContaining(['check', 'raise', 'allin']));
  });
});

describe('raises (p. 25)', () => {
  test('minimum raise is the last full increment', () => {
    let s = rules.setup(['a', 'b', 'c'], new Rng(1));
    expect(rules.isValidMove(s, 'a', { type: 'raise', to: 19 })).toEqual({ ok: false, reason: 'The minimum raise is to 20' });
    s = act(s, { type: 'raise', to: 30 }); // increment 20
    expect(rules.isValidMove(s, 'b', { type: 'raise', to: 49 })).toEqual({ ok: false, reason: 'The minimum raise is to 50' });
    s = act(s, { type: 'raise', to: 50 });
    expect(s.minRaise).toBe(20);
  });

  test('postflop the minimum bet is the big blind, and a 100 bet makes the minimum raise 200', () => {
    let s = table(['AS KS', 'QH QD'], { board: '2C 7D 9H', button: 0, street: 'flop' });
    s = { ...s, currentBet: 0, minRaise: 10, turn: 1, seats: s.seats.map((x) => ({ ...x, committed: 0, acted: false })) };
    expect(rules.isValidMove(s, 'p2', { type: 'raise', to: 9 })).toEqual({ ok: false, reason: 'The minimum bet is to 10' });
    s = act(s, { type: 'raise', to: 100 });
    expect(rules.raiseRange(s, s.seats[0]).min).toBe(200);
  });

  test('a short all-in does not reopen raising for players who already acted', () => {
    // a bets 100, b calls, c goes all-in for 150 (only 50 more: below a full raise)
    let s = table(['AS KS', 'QH QD', 'JC JD'], { board: '2C 7D 9H', stacks: [1000, 1000, 150], button: 2, street: 'flop' });
    s = { ...s, currentBet: 0, minRaise: 10, turn: 0, seats: s.seats.map((x) => ({ ...x, committed: 0, total: 0, acted: false })) };
    s = act(s, { type: 'raise', to: 100 });
    s = act(s, { type: 'call' });
    s = act(s, { type: 'allin' });
    expect(s.currentBet).toBe(150);
    expect(rules.currentPlayer(s)).toBe('p1');
    expect(rules.isValidMove(s, 'p1', { type: 'raise', to: 300 })).toEqual({ ok: false, reason: 'Raising is not reopened: call or fold' });
    expect(rules.isValidMove(s, 'p1', { type: 'call' }).ok).toBe(true);
  });

  test('malformed and out-of-turn moves are rejected', () => {
    const s = rules.setup(['a', 'b', 'c'], new Rng(1));
    expect(rules.isValidMove(s, 'b', { type: 'call' }).ok).toBe(false);
    expect(rules.isValidMove(s, 'a', { type: 'raise', to: 25.5 } as PokerMove).ok).toBe(false);
    expect(rules.isValidMove(s, 'a', { type: 'raise' } as PokerMove).ok).toBe(false);
    expect(rules.isValidMove(s, 'a', { type: 'check' })).toEqual({ ok: false, reason: 'You owe 10: call, raise or fold' });
    expect(rules.isValidMove(s, 'a', { type: 'raise', to: 1000 })).toEqual({ ok: false, reason: 'That is all your chips: go all-in (1000)' });
  });
});

describe('settlement (p. 24, 26)', () => {
  test('everyone folds to a raise: the raiser takes the blinds', () => {
    let s = rules.setup(['a', 'b', 'c'], new Rng(1));
    s = act(s, { type: 'raise', to: 30 });
    s = act(s, { type: 'fold' });
    s = act(s, { type: 'fold' });
    expect(s.result).toMatchObject({ how: 'fold', scores: { a: 15, b: -5, c: -10 }, revealed: {} });
  });

  test('side pots: contributions 50 / 120 / 200 give main 150, side 140, 80 returned', () => {
    // Button p3, so p1 posts the small blind, p2 the big blind and p3 acts first.
    let s = table(['AS AH', 'KS KH', 'QS QH'], { stacks: [50, 120, 1000], button: 2 });
    s = act(s, { type: 'raise', to: 200 }); // p3 200
    s = act(s, { type: 'allin' }); // p1 all-in for 50 total
    s = act(s, { type: 'allin' }); // p2 all-in for 120 total
    expect(s.street).toBe('finished');
    const r = s.result!;
    expect(r.pots.map((p) => [p.amount, p.eligible])).toEqual([
      [150, ['p1', 'p2', 'p3']],
      [140, ['p2', 'p3']],
    ]);
    expect(r.returned).toEqual({ p3: 80 });
    expect(Object.values(r.scores).reduce((a, b) => a + b, 0)).toBe(0);
  });

  test('when all but one are all-in the board runs out and the best hand wins', () => {
    let s = table(['AS AH', '7C 2D'], { stacks: [500, 500], button: 0 });
    s = act(s, { type: 'allin' });
    s = act(s, { type: 'call' });
    expect(s.board).toHaveLength(5);
    expect(s.burned).toHaveLength(3);
    const r = s.result!;
    expect(r.how).toBe('showdown');
    expect(Object.keys(r.revealed).sort()).toEqual(['p1', 'p2']);
    expect(r.scores.p1 + r.scores.p2).toBe(0);
    expect(rules.allCards(s)).toHaveLength(52);
  });

  test('a tie splits the pot and the odd chip goes clockwise from the button', () => {
    // The board plays (ace-high straight) for everyone: a three-way split of 21.
    const s = table(['2D 2H', '9S 8S', '3C 4C'], { board: 'AC KD QH JS 10C', button: 2 });
    let r = onStreet(s, 'river', [7, 7, 7]);
    for (let i = 0; i < 3; i++) r = act(r, { type: 'check' });
    expect(r.result!.pots).toEqual([{ amount: 21, eligible: ['p1', 'p2', 'p3'], winners: ['p1', 'p2', 'p3'] }]);
    expect(r.result!.scores).toEqual({ p1: 0, p2: 0, p3: 0 });
    // p3 folded earlier: 21 split two ways, and the odd chip goes to p1, first clockwise from the button.
    let o = onStreet(s, 'river', [7, 7, 7], [false, false, true]);
    for (let i = 0; i < 2; i++) o = act(o, { type: 'check' });
    expect(o.result!.scores).toEqual({ p1: 4, p2: 3, p3: -7 });
  });

  test('views hide other hole cards until showdown', () => {
    const s = rules.setup(['a', 'b', 'c'], new Rng(1));
    const view = JSON.stringify(rules.playerView(s, 'a'));
    for (const c of [...s.seats[1].hand, ...s.seats[2].hand, ...s.deck]) expect(view).not.toContain(`"${c.id}"`);
    expect(rules.hiddenFrom(s, 'a')).toHaveLength(4 + s.deck.length);
  });

  test('fallback always produces a legal move', () => {
    const s = rules.setup(['a', 'b', 'c', 'd'], new Rng(2));
    expect(rules.isValidMove(s, 'd', rules.fallbackMove(s, 'd')).ok).toBe(true);
  });
});

describe("Hold'em offline AI", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DistilledEngine, holeClass } = require('../src/ai/DistilledEngine');
  const ai = new DistilledEngine(new Rng(1));
  const top = (s: PokerState) => ai.rank(rules, s, rules.currentPlayer(s))[0].sort((a: { weight: number }, b: { weight: number }) => b.weight - a.weight)[0].move;

  test('classifies starting hands', () => {
    expect(holeClass(cards('AS KS'))).toBe('AKs');
    expect(holeClass(cards('10D 9C'))).toBe('T9o');
    expect(holeClass(cards('7H 7C'))).toBe('77');
  });

  test('folds 7-2 offsuit under the gun, and re-raises aces facing a raise', () => {
    // Button p6: p1 small blind, p2 big blind, p3 first to act.
    const utg = table(['AS AH', 'KD 9C', '7C 2D', 'QH JH', '5S 5D', '9H 8H'], { button: 5 });
    expect(rules.currentPlayer(utg)).toBe('p3');
    expect(top(utg).type).toBe('fold');
    let s = table(['7C 2D', 'KD 9C', 'QH JH', 'AS AH', '5S 5D', '9H 8H'], { button: 5 });
    s = act(s, { type: 'raise', to: 30 }); // p3 opens
    expect(rules.currentPlayer(s)).toBe('p4');
    expect(top(s).type).toBe('raise');
  });

  test('never re-raises a weak hand when facing a big bet on the flop', () => {
    let s = table(['7C 2D', 'AS KS'], { board: 'QH 9H 3S', button: 0 });
    s = onStreet(s, 'flop', [20, 20]);
    // Big blind (p2) acts first postflop heads-up and bets the pot; p1 holds 7-high.
    s = act(s, { type: 'raise', to: 40 });
    const moves = ai.rank(rules, s, 'p1')[0].map((c: { move: PokerMove }) => c.move.type);
    expect(moves).not.toContain('raise');
    expect(moves).not.toContain('allin');
  });
});
