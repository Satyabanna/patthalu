import { createDeck, parseCard } from '../src/core/Card';
import { GameEngine } from '../src/core/Engine';
import { Rng } from '../src/core/Rng';
import { LeastCountMove, LeastCountRules } from '../src/variants/LeastCount';

describe('Card', () => {
  test('a single deck with jokers has 54 unique cards', () => {
    const deck = createDeck({ printedJokers: 2 });
    expect(deck).toHaveLength(54);
    expect(new Set(deck.map((c) => c.id)).size).toBe(54);
  });

  test('two decks keep ids unique', () => {
    const deck = createDeck({ decks: 2 });
    expect(deck).toHaveLength(104);
    expect(new Set(deck.map((c) => c.id)).size).toBe(104);
  });

  test('parses codes', () => {
    expect(parseCard('10H')).toEqual({ id: '10H#0', rank: 10, suit: 'H' });
    expect(parseCard('as#1')).toEqual({ id: 'AS#1', rank: 1, suit: 'S' });
    expect(parseCard('JK#1')).toEqual({ id: 'JK#1', rank: 0, suit: null });
    expect(() => parseCard('1H')).toThrow();
    expect(() => parseCard('KX')).toThrow();
  });
});

describe('Rng', () => {
  test('same seed gives the same shuffle, and shuffling keeps every card', () => {
    const deck = createDeck();
    const a = new Rng(123).shuffle(deck);
    expect(new Rng(123).shuffle(deck)).toEqual(a);
    expect(new Rng(124).shuffle(deck)).not.toEqual(a);
    expect([...a].sort((x, y) => x.id.localeCompare(y.id))).toEqual([...deck].sort((x, y) => x.id.localeCompare(y.id)));
  });
});

describe('GameEngine', () => {
  const rules = new LeastCountRules({ handSize: 7, decks: 1 });

  test('rejects bad player lists', () => {
    expect(() => new GameEngine(rules, ['a'])).toThrow(/2-6 players/);
    expect(() => new GameEngine(rules, ['a', 'a'])).toThrow(/unique/);
  });

  test('deals 7 cards each and the same seed reproduces the deal', () => {
    const engine = new GameEngine(rules, ['a', 'b', 'c'], 9);
    const state = engine.getState();
    expect(state.seats.map((s) => s.hand.length)).toEqual([7, 7, 7]);
    expect(state.wildCard).not.toBeNull();
    expect(new GameEngine(rules, ['a', 'b', 'c'], 9).getState()).toEqual(state);
  });

  test('an invalid move leaves the game untouched', () => {
    const engine = new GameEngine(rules, ['a', 'b'], 7);
    const before = engine.getState();
    const result = engine.submit('b', { type: 'draw', source: 'stock' });
    expect(result).toEqual({ ok: false, reason: "It is a's turn, not b's" });
    expect(engine.getState()).toEqual(before);
    expect(engine.history).toHaveLength(0);
  });

  test('valid moves are applied and logged', () => {
    const engine = new GameEngine(rules, ['a', 'b'], 7);
    expect(engine.submit('a', { type: 'draw', source: 'stock' })).toEqual({ ok: true });
    const discard: LeastCountMove = { type: 'discard', cardIds: [engine.getState().seats[0].hand[0].id] };
    expect(engine.submit('a', discard)).toEqual({ ok: true });
    expect(engine.currentPlayer()).toBe('b');
    expect(engine.history.map((h) => h.move)).toEqual([{ type: 'draw', source: 'stock' }, discard]);
  });

  test("a player's view hides opponents' cards and lists legal moves only on their turn", () => {
    const engine = new GameEngine(rules, ['a', 'b'], 7);
    const aHand = engine.getState().seats[0].hand.map((c) => c.id);

    const bView = engine.viewFor('b');
    expect(bView.isYourTurn).toBe(false);
    expect(bView.legalMoves).toEqual([]);
    expect(bView.table.opponents).toEqual([{ id: 'a', cardCount: 7 }]);
    const bJson = JSON.stringify(bView);
    for (const id of aHand) expect(bJson).not.toContain(`"${id}"`);

    const aView = engine.viewFor('a');
    expect(aView.isYourTurn).toBe(true);
    expect(aView.table.hand).toEqual(aHand);
    expect(aView.legalMoves).toContainEqual({ type: 'draw', source: 'stock' });
  });
});
