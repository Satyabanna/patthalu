import { GameEngine } from '../src/core/Engine';
import { Rng } from '../src/core/Rng';
import { RummyMove, RummyRules } from '../src/variants/Rummy';
import { analyzeHand, classifyGroup, isPureSequence, isSequence, isSet } from '../src/variants/RummyMelds';
import { cards, cardsInPlay, table } from './helpers';

const WIN = 'AH 2H 3H 4S 5S 6S 7D 7C 7H 9C 10C JC QC';
/** 123 points, no sequence possible (a set of kings doesn't help without sequences). */
const HIGH = 'KS#1 JS#1 9S#1 KH#1 JH#1 9H#1 KD#1 JD#1 9D#1 KC#1 JC#1 9C#1 7S#1';

describe('melds', () => {
  test('pure sequences: ace low or high, never wrapping', () => {
    expect(isPureSequence(cards('AH 2H 3H'))).toBe(true);
    expect(isPureSequence(cards('QS KS AS'))).toBe(true);
    expect(isPureSequence(cards('3D 4D 5D 6D 7D'))).toBe(true);
    expect(isPureSequence(cards('KS AS 2S'))).toBe(false);
    expect(isSequence(cards('KS AS 2S'), null)).toBe(false);
    expect(isPureSequence(cards('4H 5S 6H'))).toBe(false);
    expect(isPureSequence(cards('4H 5H'))).toBe(false);
    expect(isPureSequence(cards('4H 6H 7H'))).toBe(false);
  });

  test('a wild-rank card in its natural place keeps a sequence pure', () => {
    expect(classifyGroup(cards('4H 5H 6H'), 5)).toBe('pure-sequence');
  });

  test('impure sequences fill gaps with printed or wild jokers', () => {
    expect(classifyGroup(cards('4H JK 6H'), null)).toBe('impure-sequence');
    expect(classifyGroup(cards('4H 5S 6H'), 5)).toBe('impure-sequence');
    expect(classifyGroup(cards('QS JK AS'), null)).toBe('impure-sequence');
    expect(classifyGroup(cards('4H JK 8H'), null)).toBeNull();
    expect(classifyGroup(cards('4H JK 6S'), null)).toBeNull();
  });

  test('sets are 3-4 cards of one rank in distinct suits', () => {
    expect(isSet(cards('7H 7S 7D'), null)).toBe(true);
    expect(isSet(cards('7H 7S 7D 7C'), null)).toBe(true);
    expect(isSet(cards('7H 7S JK'), null)).toBe(true);
    expect(isSet(cards('7H 7H#1 7S'), null)).toBe(false);
    expect(isSet(cards('7H 7S 7D 7C JK'), null)).toBe(false);
    expect(isSet(cards('7H 7S'), null)).toBe(false);
    expect(isSet(cards('7H 7S 8D'), null)).toBe(false);
  });
});

describe('hand analysis', () => {
  test('recognises a finished hand', () => {
    const analysis = analyzeHand(cards(WIN), null);
    expect(analysis.canDeclare).toBe(true);
    expect(analysis.penalty).toBe(0);
    expect(analysis.arrangement!.groups.map((g) => g.kind).sort()).toEqual([
      'pure-sequence',
      'pure-sequence',
      'pure-sequence',
      'set',
    ]);
  });

  test('a joker can complete the second sequence', () => {
    expect(analyzeHand(cards('AH 2H 3H 4S JK 6S 7D 7C 7H 9C 10C JC QC'), null).canDeclare).toBe(true);
  });

  test('without a pure sequence nothing is declarable and every card counts', () => {
    const analysis = analyzeHand(cards('2H JK 4H 5S JK#1 7S 7D 7C 7H 9C 9D 9S KD'), null);
    expect(analysis.canDeclare).toBe(false);
    expect(analysis.arrangement).toBeNull();
    expect(analysis.penalty).toBe(76);
  });

  test('with only a pure sequence, everything else counts (sets included)', () => {
    const analysis = analyzeHand(cards('AH 2H 3H 5S 7S 9D JD KC 4C 4D 4S 6C 8D'), null);
    expect(analysis.canDeclare).toBe(false);
    expect(analysis.penalty).toBe(82 - 15);
  });

  test('with two sequences only ungrouped cards count', () => {
    const analysis = analyzeHand(cards('AH 2H 3H 4S 5S 6S 7D 7C 7H 9C 10C KD QS'), null);
    expect(analysis.penalty).toBe(39);
    expect(analysis.arrangement!.deadwood.map((c) => c.id).sort()).toEqual(['10C#0', '9C#0', 'KD#0', 'QS#0']);
  });
});

describe('13-card Rummy rules', () => {
  const rules = new RummyRules();
  const rng = new Rng(1);
  const play = (state: ReturnType<typeof table>, player: string, move: RummyMove) => {
    expect(rules.isValidMove(state, player, move)).toEqual({ ok: true });
    return rules.applyMove(state, player, move, rng);
  };

  test('jokers cannot be picked from the discard pile', () => {
    const reason = { ok: false, reason: 'Jokers cannot be picked from the discard pile' };
    const draw: RummyMove = { type: 'draw', source: 'discard' };
    expect(rules.isValidMove(table({ p1: WIN, p2: HIGH }, { discard: 'JK#9' }), 'p1', draw)).toEqual(reason);
    expect(rules.isValidMove(table({ p1: WIN, p2: HIGH }, { discard: '8D#9', wildRank: 8 }), 'p1', draw)).toEqual(reason);
    expect(rules.isValidMove(table({ p1: WIN, p2: HIGH }, { discard: '8D#9' }), 'p1', draw).ok).toBe(true);
  });

  test('draw then discard passes the turn', () => {
    const drawn = play(table({ p1: WIN, p2: HIGH }), 'p1', { type: 'draw', source: 'stock' });
    expect(drawn.seats[0].hand).toHaveLength(14);
    expect(rules.isValidMove(drawn, 'p1', { type: 'discard', cardId: 'KS#1' }).ok).toBe(false);
    const next = play(drawn, 'p1', { type: 'discard', cardId: '4C#9' });
    expect(next.turn).toBe(1);
    expect(next.discardPile.at(-1)?.id).toBe('4C#9');
  });

  test('a valid declaration scores 0 and charges opponents their capped penalty', () => {
    const state = table({ p1: `${WIN} KD`, p2: HIGH, p3: 'AH#1 2H#1 3H#1 4S#1 5S#1 6S#1 7D#1 7C#1 7H#1 9C#1 10C#1 KD#2 QS#1' }, { phase: 'discard' });
    const end = play(state, 'p1', { type: 'declare', cardId: 'KD#0' });
    expect(rules.isGameOver(end)).toBe(true);
    expect(end.result).toMatchObject({ declaredBy: 'p1', valid: true, scores: { p1: 0, p2: 80, p3: 39 } });
    expect(end.discardPile.at(-1)?.id).toBe('KD#0');
  });

  test('a wrong declaration costs the declarer 80 and nobody else anything', () => {
    const state = table({ p1: `${HIGH} 5H`, p2: WIN }, { phase: 'discard' });
    const end = play(state, 'p1', { type: 'declare', cardId: '5H#0' });
    expect(end.result).toMatchObject({ valid: false, scores: { p1: 80, p2: 0 } });
  });

  test('live scores are capped penalties', () => {
    expect(rules.calculateScore(table({ p1: WIN, p2: HIGH }))).toEqual({ p1: 0, p2: 80 });
  });

  test('fallback declares a completed hand', () => {
    const state = table({ p1: `${WIN} KD`, p2: HIGH }, { phase: 'discard' });
    expect(rules.fallbackMove(state, 'p1')).toEqual({ type: 'declare', cardId: 'KD#0' });
  });

  test('fallback takes a discard that improves the hand, otherwise draws from the stock', () => {
    const hand = 'AH 2H 4S 5S 6S 7D 7C 7H 9C 10C JC QC KD';
    expect(rules.fallbackMove(table({ p1: hand, p2: HIGH }, { discard: '3H#1' }), 'p1')).toEqual({ type: 'draw', source: 'discard' });
    expect(rules.fallbackMove(table({ p1: hand, p2: HIGH }, { discard: 'KH#1' }), 'p1')).toEqual({ type: 'draw', source: 'stock' });
  });

  test('fallback discards the highest useless card', () => {
    const state = table({ p1: 'AH 2H 3H 4S 5S 6S 7D 7C 7H 9C 10C JC 2D KS', p2: HIGH }, { phase: 'discard' });
    expect(rules.fallbackMove(state, 'p1')).toEqual({ type: 'discard', cardId: 'KS#0' });
  });

  test.each([1, 2])('fallback-only games stay legal and conserve cards (seed %i)', (seed) => {
    const engine = new GameEngine(rules, ['a', 'b'], seed);
    const total = cardsInPlay(engine.getState());
    expect(total).toBe(105); // 2 decks + 2 jokers, minus the wild cut card
    for (let i = 0; i < 80 && !engine.isGameOver(); i++) {
      const player = engine.currentPlayer()!;
      expect(engine.submit(player, rules.fallbackMove(engine.getState(), player))).toEqual({ ok: true });
      expect(cardsInPlay(engine.getState())).toBe(total);
    }
  });
});
