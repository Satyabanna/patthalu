import { parseCard } from '../src/core/Card';
import { GameEngine } from '../src/core/Engine';
import { Rng } from '../src/core/Rng';
import { LeastCountMove, LeastCountRules } from '../src/variants/LeastCount';
import { cards, cardsInPlay, ids, table } from './helpers';

const rules = new LeastCountRules();
const multi = new LeastCountRules({ multiDiscard: true });
const rng = new Rng(1);
const play = (state: ReturnType<typeof table>, player: string, move: LeastCountMove) => {
  expect(rules.isValidMove(state, player, move)).toEqual({ ok: true });
  return rules.applyMove(state, player, move, rng);
};

describe('card values', () => {
  test('A=10, pips at face value, J/Q/K=10, jokers 0', () => {
    const value = (code: string, wild: number | null = null) => rules.cardValue(parseCard(code), wild);
    expect(value('AS')).toBe(10);
    expect(value('7H')).toBe(7);
    expect(value('10S')).toBe(10);
    expect(['JC', 'QD', 'KH'].map((c) => value(c))).toEqual([10, 10, 10]);
    expect(value('JK')).toBe(0);
    expect(value('5D', 5)).toBe(0);
  });

  test('hand totals respect the wild rank', () => {
    expect(rules.handTotal(cards('AS KH JK 5D'), 5)).toBe(20);
    expect(rules.handTotal(cards('AS KH JK 5D'), null)).toBe(25);
  });
});

describe('zero-scoring runs and sets', () => {
  const score = (codes: string, wild: number | null = null) => rules.handScore(cards(codes), wild);

  test('a same-suit run of 3 or 4 scores 0, Ace low or high', () => {
    expect(score('4H 5H 6H KS')).toBe(10);
    expect(score('3S 4S 5S 6S 9D')).toBe(9);
    expect(score('QH KH AH 2S')).toBe(2);
    expect(score('AD 2D 3D 9C')).toBe(9);
  });

  test('mixed suits, wrapping and joker gaps do not count', () => {
    expect(score('4H 5D 6H KS')).toBe(25);
    expect(score('KS AS 2S')).toBe(22);
    expect(score('4H JK 6H')).toBe(10);
  });

  test('a pure run of any length scores 0', () => {
    expect(score('3S 4S 5S 6S 7S 9D')).toBe(9);
  });

  test('sets count while the hand lacks the 4-card + 3-card pure runs', () => {
    expect(score('9C 10C JC 5S 5D 5C JK')).toBe(15);
    expect(score('7H 7S 7D 4C 5C 6C KD')).toBe(31);
    // Two 3-card runs are not enough: one must have 4+ cards.
    expect(score('2H 3H 4H 9C 10C JC 5S 5D 5C KD')).toBe(25);
  });

  test('with a 4-card and a 3-card pure run, sets score 0 too (jokers allowed, suits must differ)', () => {
    expect(score('2H 3H 4H 5H 9C 10C JC 5S 5D 5C KD')).toBe(10);
    expect(score('2H 3H 4H 5H 9C 10C JC 8S 8D JK KD')).toBe(10);
    expect(score('2H 3H 4H 5H 9C 10C JC 8S 8S#1 8D KD')).toBe(34);
    // Off: sets never score 0.
    const runsOnly = new LeastCountRules({ setsAfterPure: false });
    expect(runsOnly.handScore(cards('2H 3H 4H 5H 9C 10C JC 5S 5D 5C KD'), null)).toBe(25);
  });

  test('the breakdown names the groups', () => {
    const { zeroGroups } = rules.scoreBreakdown(cards('2H 3H 4H 5H 9C 10C JC 7H 7S 7D KD'), null);
    expect(zeroGroups.map((g) => [g.kind, g.cards.map((c) => c.id).sort()])).toEqual(
      expect.arrayContaining([
        ['sequence', ['2H#0', '3H#0', '4H#0', '5H#0']],
        ['sequence', ['10C#0', '9C#0', 'JC#0']],
        ['set', ['7D#0', '7H#0', '7S#0']],
      ]),
    );
  });

  test('show eligibility and round scores use the melded score', () => {
    const state = table({ p1: '4H 5H 6H 2C', p2: '3S' });
    expect(rules.isValidMove(state, 'p1', { type: 'show' })).toEqual({ ok: true });
    expect(play(state, 'p1', { type: 'show' }).result).toMatchObject({ valid: true, scores: { p1: 0, p2: 3 } });
  });

  test('fallback keeps a run together and sheds the loose high card', () => {
    const state = table({ p1: '4H 5H 6H KS 2C', p2: 'KD' }, { phase: 'discard' });
    expect(rules.scoreShed(cards('4H 5H 6H KS 2C'), ['6H#0'], null)).toBe(-9);
    expect(rules.fallbackMove(state, 'p1')).toEqual({ type: 'discard', cardIds: ['KS#0'] });
  });
});

describe('show', () => {
  test('is rejected when the hand is above the threshold', () => {
    const result = rules.isValidMove(table({ p1: 'KS 2H', p2: 'AS' }), 'p1', { type: 'show' });
    expect(result).toEqual({ ok: false, reason: 'Your hand scores 12; a show needs 10 or less' });
  });

  test('is only allowed at the start of a turn', () => {
    const state = table({ p1: 'AS 2H 3C', p2: 'KS' }, { phase: 'discard' });
    expect(rules.isValidMove(state, 'p1', { type: 'show' }).ok).toBe(false);
  });

  test('with the strictly lowest hand scores 0 and charges everyone their totals', () => {
    const end = play(table({ p1: '2S 2H', p2: 'KS QH', p3: '5D 4C' }), 'p1', { type: 'show' });
    expect(rules.isGameOver(end)).toBe(true);
    expect(end.result).toMatchObject({ declaredBy: 'p1', valid: true, scores: { p1: 0, p2: 20, p3: 9 } });
    expect(rules.calculateScore(end)).toEqual({ p1: 0, p2: 20, p3: 9 });
    expect(rules.currentPlayer(end)).toBeNull();
  });

  test('a tie for lowest goes to the caller', () => {
    const end = play(table({ p1: '2S 3H', p2: '5C', p3: 'KS' }), 'p1', { type: 'show' });
    expect(end.result).toMatchObject({ valid: true, scores: { p1: 0, p2: 5, p3: 10 } });
  });

  test('someone strictly lower makes it a wrong show: caller pays the penalty, the lowest hand scores 0', () => {
    const end = play(table({ p1: '2S 4H', p2: '5C', p3: 'KS' }), 'p1', { type: 'show' });
    expect(end.result).toMatchObject({ valid: false, scores: { p1: 40, p2: 0, p3: 10 } });
  });

  test('with callerWinsTies off, a tie is a wrong show', () => {
    const strict = new LeastCountRules({ callerWinsTies: false });
    const end = strict.applyMove(table({ p1: '2S 3H', p2: '5C', p3: 'KS' }), 'p1', { type: 'show' }, rng);
    expect(end.result).toMatchObject({ valid: false, scores: { p1: 40, p2: 0, p3: 10 } });
  });

  test('no further moves are accepted after a show', () => {
    const end = play(table({ p1: 'AS', p2: 'KS' }), 'p1', { type: 'show' });
    expect(rules.isValidMove(end, 'p2', { type: 'draw', source: 'stock' })).toEqual({ ok: false, reason: 'The round is over' });
    expect(rules.legalMoves(end, 'p2')).toEqual([]);
  });
});

describe('turn flow', () => {
  const start = () => table({ p1: '7H 7S 2C', p2: 'KS QS' });

  test('you must draw before discarding', () => {
    const result = rules.isValidMove(start(), 'p1', { type: 'discard', cardIds: ids('2C') });
    expect(result).toEqual({ ok: false, reason: 'You must draw a card first' });
  });

  test('you cannot draw twice', () => {
    const drawn = play(start(), 'p1', { type: 'draw', source: 'stock' });
    expect(rules.isValidMove(drawn, 'p1', { type: 'draw', source: 'stock' }).ok).toBe(false);
  });

  test('by default exactly one card is discarded, so the hand keeps its size', () => {
    const drawn = play(start(), 'p1', { type: 'draw', source: 'stock' });
    expect(rules.isValidMove(drawn, 'p1', { type: 'discard', cardIds: ids('7H 7S') })).toEqual({ ok: false, reason: 'Discard exactly one card' });
    const next = play(drawn, 'p1', { type: 'discard', cardIds: ids('7H') });
    expect(next.seats[0].hand).toHaveLength(3);
    expect(next.discardPile.at(-1)?.id).toBe('7H#0');
    expect(next.turn).toBe(1);
  });

  test('with multiDiscard, several same-rank cards can go together', () => {
    const drawn = multi.applyMove(start(), 'p1', { type: 'draw', source: 'stock' }, rng);
    expect(drawn.seats[0].hand.map((c) => c.id)).toEqual([...ids('7H 7S 2C'), '4C#9']);
    expect(multi.isValidMove(drawn, 'p1', { type: 'discard', cardIds: ids('7H 7S') })).toEqual({ ok: true });
    const next = multi.applyMove(drawn, 'p1', { type: 'discard', cardIds: ids('7H 7S') }, rng);
    expect(next.seats[0].hand.map((c) => c.id)).toEqual(['2C#0', '4C#9']);
    expect(next.discardPile.map((c) => c.id)).toEqual(['5D#9', '7H#0', '7S#0']);
    expect(next.turn).toBe(1);
    expect(next.phase).toBe('draw');
  });

  test('drawing from the discard pile takes its top card', () => {
    const drawn = play(start(), 'p1', { type: 'draw', source: 'discard' });
    expect(drawn.seats[0].hand.at(-1)?.id).toBe('5D#9');
    expect(drawn.discardPile).toEqual([]);
  });

  test('rejects mixed ranks, unheld cards, repeated cards and emptying the hand', () => {
    const drawn = play(start(), 'p1', { type: 'draw', source: 'stock' });
    const check = (cardIds: string[]) => rules.isValidMove(drawn, 'p1', { type: 'discard', cardIds });
    expect(check(ids('7H 2C'))).toEqual({ ok: false, reason: 'Discard exactly one card' });
    expect(multi.isValidMove(drawn, 'p1', { type: 'discard', cardIds: ids('7H 2C') })).toEqual({ ok: false, reason: 'Discarded cards must all share one rank' });
    expect(check(ids('KS'))).toEqual({ ok: false, reason: 'You can only discard cards you hold, each once' });
    expect(check(ids('7H 7H'))).toEqual({ ok: false, reason: 'You can only discard cards you hold, each once' });
    expect(check([])).toEqual({ ok: false, reason: 'Discard at least one card' });

    const pair = table({ p1: '7H 7S', p2: 'KS' }, { phase: 'discard' });
    expect(multi.isValidMove(pair, 'p1', { type: 'discard', cardIds: ids('7H 7S') })).toEqual({
      ok: false,
      reason: 'You must keep at least one card',
    });
  });

  test("rejects moves out of turn and from an empty discard pile", () => {
    expect(rules.isValidMove(start(), 'p2', { type: 'draw', source: 'stock' }).ok).toBe(false);
    const empty = table({ p1: '7H', p2: 'KS' }, { discard: '' });
    expect(rules.isValidMove(empty, 'p1', { type: 'draw', source: 'discard' })).toEqual({
      ok: false,
      reason: 'The discard pile is empty',
    });
  });

  test('rejects malformed moves instead of throwing', () => {
    const drawn = play(start(), 'p1', { type: 'draw', source: 'stock' });
    const bad = (move: unknown, state = drawn) => rules.isValidMove(state, 'p1', move as LeastCountMove).ok;
    expect(bad(null)).toBe(false);
    expect(bad({ type: 'fly' })).toBe(false);
    expect(bad({ type: 'discard' })).toBe(false);
    expect(bad({ type: 'discard', cardIds: 'AS#0' })).toBe(false);
    expect(bad({ type: 'draw', source: 'deck' }, start())).toBe(false);
  });

  test('an empty stock is refilled from the discard pile, keeping its top card', () => {
    const state = table({ p1: '7H', p2: 'KS' }, { stock: '', discard: 'AS#9 2S#9 3S#9' });
    const drawn = play(state, 'p1', { type: 'draw', source: 'stock' });
    expect(drawn.discardPile.map((c) => c.id)).toEqual(['3S#9']);
    expect(drawn.stock).toHaveLength(1);
    expect(drawn.seats[0].hand).toHaveLength(2);
    expect(cardsInPlay(drawn)).toBe(cardsInPlay(state));
  });

  test('the input state is never mutated', () => {
    const state = start();
    const copy = structuredClone(state);
    play(state, 'p1', { type: 'draw', source: 'stock' });
    expect(state).toEqual(copy);
  });
});

describe('legal and fallback moves', () => {
  test('legal discards are one card each; with multiDiscard, every same-rank group that leaves a card', () => {
    const state = table({ p1: '7H 7S 2C', p2: 'KS' }, { phase: 'discard' });
    expect(rules.legalMoves(state, 'p1').map((m) => (m.type === 'discard' ? m.cardIds : m))).toEqual([['7H#0'], ['7S#0'], ['2C#0']]);
    expect(multi.legalMoves(state, 'p1').map((m) => (m.type === 'discard' ? m.cardIds : m))).toEqual([
      ['7H#0'],
      ['7S#0'],
      ['7H#0', '7S#0'],
      ['2C#0'],
    ]);
  });

  test('fallback sheds the most points', () => {
    const state = table({ p1: '7H 7S KC AS', p2: 'KS' }, { phase: 'discard' });
    expect(rules.fallbackMove(state, 'p1')).toEqual({ type: 'discard', cardIds: ['KC#0'] });
    expect(multi.fallbackMove(state, 'p1')).toEqual({ type: 'discard', cardIds: ['7H#0', '7S#0'] });
  });

  test('fallback picks up a cheap discard and shows a tiny hand', () => {
    expect(rules.fallbackMove(table({ p1: 'KH 9C', p2: 'KS' }, { discard: '2S#9' }), 'p1')).toEqual({ type: 'draw', source: 'discard' });
    expect(rules.fallbackMove(table({ p1: 'KH 9C', p2: 'KS' }, { discard: '8S#9' }), 'p1')).toEqual({ type: 'draw', source: 'stock' });
    expect(rules.fallbackMove(table({ p1: 'JK 2C', p2: 'KS' }), 'p1')).toEqual({ type: 'show' });
  });

  test.each([1, 2, 3])('fallback-only games stay legal and conserve cards (seed %i)', (seed) => {
    const engine = new GameEngine(rules, ['a', 'b', 'c', 'd'], seed);
    const total = cardsInPlay(engine.getState());
    expect(total).toBe(105); // 2 decks + 2 jokers, minus the wild cut card
    expect(engine.getState().seats[0].hand).toHaveLength(13);
    for (let i = 0; i < 400 && !engine.isGameOver(); i++) {
      const player = engine.currentPlayer()!;
      expect(engine.submit(player, rules.fallbackMove(engine.getState(), player))).toEqual({ ok: true });
      expect(cardsInPlay(engine.getState())).toBe(total);
    }
  });
});
