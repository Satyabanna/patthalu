import { GameEngine } from '../src/core/Engine';
import { DrawDiscardState, isJoker } from '../src/core/DrawDiscard';
import { Rng } from '../src/core/Rng';
import { LeastCountRules } from '../src/variants/LeastCount';
import { RummyRules } from '../src/variants/Rummy';
import { analyzeHand, CLASSIC_REQUIREMENT, holdsRequirement, PURE_4_3_REQUIREMENT } from '../src/variants/RummyMelds';
import { redactState } from '../ui/src/game/session';
import { cards, ids, table } from './helpers';

describe('two pure sequences (4 + 3) rule', () => {
  // Pure 4 (2-5H), pure 3 (9-JC), set of 7s with a joker, impure run with a joker.
  const complete = cards('2H 3H 4H 5H 9C 10C JC 7S 7D JK 4S 6S JK#1');

  test('a hand with a 4-card and a 3-card pure sequence and other melds can declare', () => {
    expect(analyzeHand(complete, null, PURE_4_3_REQUIREMENT).canDeclare).toBe(true);
  });

  test('two 3-card pure sequences are not enough, and neither is one long one plus impure runs', () => {
    const twoShort = cards('2H 3H 4H 9C 10C JC 7S 7D 7H JK 4S 6S QD');
    expect(analyzeHand(twoShort, null, PURE_4_3_REQUIREMENT).canDeclare).toBe(false);
    expect(analyzeHand(cards('2H 3H 4H 9C 10C JC 7S 7D 7H JK 4S 6S 5S'), null, CLASSIC_REQUIREMENT).canDeclare).toBe(true);
    const oneLong = cards('2H 3H 4H 5H 9C JK JC 7S 7D 7H 4S 6S JK#1');
    expect(analyzeHand(oneLong, null, PURE_4_3_REQUIREMENT).canDeclare).toBe(false);
  });

  test('a 7-card pure run can be split into the 4 and the 3', () => {
    expect(holdsRequirement(cards('3D 4D 5D 6D 7D 8D 9D'), PURE_4_3_REQUIREMENT)).toBe(true);
    expect(holdsRequirement(cards('3D 4D 5D 6D 7D 8D'), PURE_4_3_REQUIREMENT)).toBe(false);
  });

  test('the Rummy room setting switches the declaration rule', () => {
    const classic = new RummyRules();
    const strict = new RummyRules({ declareRule: 'pure-4-3' });
    const hand = cards('2H 3H 4H 9C 10C JC 7C 7D 7H JK 4S 6S 5S');
    expect(classic.analyze(hand, null).canDeclare).toBe(true);
    expect(strict.analyze(hand, null).canDeclare).toBe(false);
    expect(strict.analyze(complete, null).canDeclare).toBe(true);
  });
});

describe('open card', () => {
  test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])('is never a joker (seed %i)', (seed) => {
    for (const rules of [new RummyRules(), new LeastCountRules()]) {
      const state = rules.setup(['a', 'b', 'c', 'd', 'e', 'f'], new Rng(seed));
      expect(isJoker(state.discardPile[0], state.wildRank)).toBe(false);
    }
  });
});

describe('closed joker', () => {
  const rules = new RummyRules({ closedJoker: true });

  test('the wild card is hidden from players until they hold the 4 + 3 pure sequences', () => {
    const engine = new GameEngine(rules, ['a', 'b'], 4);
    const state = engine.getState();
    expect(state.jokerSeenBy).toEqual([]);
    const view = redactState(rules as never, state, 'a') as DrawDiscardState;
    expect(view.wildRank).toBeNull();
    expect(view.wildCard?.id).toMatch(/^hidden/);
    expect(rules.playerView(state, 'a').wildCard).toBe('closed');
    // An open-joker table shows it.
    const open = new GameEngine(new RummyRules(), ['a', 'b'], 4).getState();
    expect((redactState(new RummyRules() as never, open, 'a') as DrawDiscardState).wildRank).toBe(open.wildRank);
  });

  test('a player who completes the 4 + 3 pure sequences sees it, and only them', () => {
    const start: DrawDiscardState = {
      ...table({ a: '2H 3H 4H 5H 9C 10C KS QD 8S 7D 6C AS 2S', b: 'KD' }, { stock: 'JC' }),
      wildCard: cards('9D#9')[0],
      wildRank: 9,
      jokerSeenBy: [],
    };
    const drawn = rules.applyMove(start, 'a', { type: 'draw', source: 'stock' }, new Rng(1));
    expect(drawn.jokerSeenBy).toEqual(['a']);
    expect((redactState(rules as never, drawn, 'a') as DrawDiscardState).wildRank).toBe(9);
    expect((redactState(rules as never, drawn, 'b') as DrawDiscardState).wildRank).toBeNull();
    // Breaking the runs later does not hide it again.
    const discarded = rules.applyMove(drawn, 'a', { type: 'discard', cardId: ids('JC')[0] }, new Rng(1));
    expect(discarded.jokerSeenBy).toEqual(['a']);
  });

  test('Least Count supports it too', () => {
    const lc = new LeastCountRules({ closedJoker: true });
    const state = new GameEngine(lc, ['a', 'b'], 9).getState();
    expect((redactState(lc as never, state, 'b') as DrawDiscardState).wildRank).toBeNull();
  });
});
