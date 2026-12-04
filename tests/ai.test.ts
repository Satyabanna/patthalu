import Anthropic from '@anthropic-ai/sdk';
import { AiDirector } from '../src/ai/AiDirector';
import { DistilledEngine } from '../src/ai/DistilledEngine';
import { pickIntelligent, safetyNetMove, WeightedMove } from '../src/ai/IntelligentRandom';
import { AnthropicMoveModel, LlmClient, MOVE_REPLY_SCHEMA, parseMoveReply } from '../src/ai/LlmClient';
import { MockMoveModel } from '../src/ai/MockMoveModel';
import { DrawDiscardState } from '../src/core/DrawDiscard';
import { GameEngine } from '../src/core/Engine';
import { Rng } from '../src/core/Rng';
import { GameRules } from '../src/core/RulesInterface';
import { LeastCountMove, LeastCountRules } from '../src/variants/LeastCount';
import { RummyRules } from '../src/variants/Rummy';
import { table } from './helpers';

const leastCount = new LeastCountRules();
const rummy = new RummyRules();
const quiet = { warn: jest.fn() };
const WIN = 'AH 2H 3H 4S 5S 6S 7D 7C 7H 9C 10C JC QC';
const HIGH = 'KS#1 JS#1 9S#1 KH#1 JH#1 9H#1 KD#1 JD#1 9D#1 KC#1 JC#1 9C#1 7S#1';

/** The same rules under an unknown id, so no distilled strategy matches. Overrides replace single methods. */
function disguise<S, M>(rules: GameRules<S, M>, overrides: Partial<GameRules<S, M>> = {}): GameRules<S, M> {
  return new Proxy(rules, {
    get: (target, key) => (key === 'id' ? 'mystery' : key in overrides ? overrides[key as keyof GameRules<S, M>] : Reflect.get(target, key)),
    getPrototypeOf: () => Object.prototype,
  });
}

beforeEach(() => quiet.warn.mockClear());

describe('IntelligentRandom', () => {
  const profile = { topK: 3, rankOdds: [0.7, 0.2, 0.1], maxRegret: 5 };
  const options = (...weights: number[]): WeightedMove<string>[] => weights.map((w, i) => ({ move: `m${i}`, weight: w }));

  test('a forced move always wins', () => {
    const candidates = [...options(10, 9), { move: 'win', weight: -1, forced: true }];
    expect(pickIntelligent(candidates, profile, new Rng(1)).move).toBe('win');
  });

  test('picks among the top 3 at roughly 70/20/10, never a move beyond them', () => {
    const rng = new Rng(5);
    const counts: Record<string, number> = {};
    for (let i = 0; i < 5000; i++) {
      const move = pickIntelligent(options(1, 10, 9, 8, 7), profile, rng).move;
      counts[move] = (counts[move] ?? 0) + 1;
    }
    expect(Object.keys(counts).sort()).toEqual(['m1', 'm2', 'm3']);
    expect(counts.m1 / 5000).toBeCloseTo(0.7, 1);
    expect(counts.m2 / 5000).toBeCloseTo(0.2, 1);
    expect(counts.m3 / 5000).toBeCloseTo(0.1, 1);
  });

  test('never picks a move that trails the best by more than maxRegret', () => {
    const rng = new Rng(2);
    for (let i = 0; i < 500; i++) expect(pickIntelligent(options(10, 2, 1), profile, rng).move).toBe('m0');
  });

  test('safety net uses the rule-based fallback when it works', () => {
    const state = table({ p1: '7H 7S KC AS', p2: 'KS' }, { phase: 'discard' });
    expect(safetyNetMove(leastCount, state, 'p1', new Rng(1))).toEqual(leastCount.fallbackMove(state, 'p1'));
  });

  test('safety net falls back to random legal moves, avoiding a risky show', () => {
    const broken = disguise(leastCount, {
      fallbackMove: () => {
        throw new Error('boom');
      },
    });
    const state = table({ p1: 'AH 2C', p2: 'KS' });
    const rng = new Rng(3);
    for (let i = 0; i < 50; i++) {
      const move = safetyNetMove(broken, state, 'p1', rng);
      expect(move.type).toBe('draw');
      expect(leastCount.isValidMove(state, 'p1', move).ok).toBe(true);
    }
  });
});

describe('DistilledEngine', () => {
  const engine = new DistilledEngine(new Rng(1));

  test('Least Count: sheds the high card, never a low card', () => {
    const state = table({ p1: '7H 7S KC 2S', p2: 'KS 2D 3D' }, { phase: 'discard' });
    const [ranked] = engine.rank(leastCount, state, 'p1');
    expect(ranked.sort((a, b) => b.weight - a.weight)[0].move).toEqual({ type: 'discard', cardIds: ['KC#0'] });
    const [multiRanked] = engine.rank(new LeastCountRules({ multiDiscard: true }), state, 'p1');
    expect(multiRanked.sort((a, b) => b.weight - a.weight)[0].move).toEqual({ type: 'discard', cardIds: ['7H#0', '7S#0'] });
    const rng = new Rng(9);
    const picker = new DistilledEngine(rng);
    for (let i = 0; i < 200; i++) {
      const { move } = picker.chooseMove(leastCount, state, 'p1');
      expect(move).not.toEqual({ type: 'discard', cardIds: ['2S#0'] });
    }
  });

  test('Least Count: shows a low hand, but tightens against fast-shedding opponents', () => {
    expect(engine.chooseMove(leastCount, table({ p1: '2H 2C', p2: 'KS 2D 3D 4D' }), 'p1').move).toEqual({ type: 'show' });
    const safe = table({ p1: 'JK 3C', p2: 'KS' }); // score 3, opponent down to 1 card: limit 4 - 1
    expect(engine.chooseMove(leastCount, safe, 'p1').move).toEqual({ type: 'show' });
    const tooHigh = table({ p1: '2H 2C', p2: 'KS' }); // score 4 > 3
    expect(engine.chooseMove(leastCount, tooHigh, 'p1').move.type).toBe('draw');
    expect(engine.chooseMove(leastCount, table({ p1: '2H 2C', p2: 'KS 2D 3D' }), 'p1').move).toEqual({ type: 'show' });
  });

  test('Least Count: grows more willing to show as a round drags on', () => {
    const hand = { p1: '2H 4C', p2: 'KS 2D 3D 4D' }; // score 6; base limit with one opponent is 4
    expect(engine.chooseMove(leastCount, table(hand), 'p1').move.type).toBe('draw');
    const late = { ...table(hand), turnsPlayed: 24 }; // 12 own turns: +2
    expect(engine.chooseMove(leastCount, late, 'p1').move).toEqual({ type: 'show' });
  });

  test('Least Count: a cheap discard outranks the unknown stock card', () => {
    const [ranked] = engine.rank(leastCount, table({ p1: 'KH 9C 8D', p2: 'KS 2D' }, { discard: '2S#9' }), 'p1');
    expect(ranked.sort((a, b) => b.weight - a.weight)[0].move).toEqual({ type: 'draw', source: 'discard' });
  });

  test('Rummy: declares a complete hand', () => {
    const state = table({ p1: `${WIN} KD`, p2: HIGH }, { phase: 'discard' });
    expect(engine.chooseMove(rummy, state, 'p1').move).toEqual({ type: 'declare', cardId: 'KD#0' });
  });

  test('Rummy: throws the isolated high card, never a joker', () => {
    const state = table({ p1: 'AH 2H 3H 4S 5S 6S 7D 7C 7H 9C 10C JK 2D KS', p2: HIGH }, { phase: 'discard' });
    const { move, candidates } = engine.chooseMove(rummy, state, 'p1');
    expect(move).toEqual({ type: 'discard', cardId: 'KS#0' });
    expect(candidates.at(-1)?.move).toEqual({ type: 'discard', cardId: 'JK#0' });
  });

  test('Rummy: picks up a discard that completes the hand, ignores one that does not', () => {
    const hand = 'AH 2H 4S 5S 6S 7D 7C 7H 9C 10C JC QC KD';
    expect(engine.chooseMove(rummy, table({ p1: hand, p2: HIGH }, { discard: '3H#1' }), 'p1').move).toEqual({ type: 'draw', source: 'discard' });
    expect(engine.chooseMove(rummy, table({ p1: hand, p2: HIGH }, { discard: '8S#1' }), 'p1').move).toEqual({ type: 'draw', source: 'stock' });
  });

  test('throws for a variant it has no strategy for', () => {
    expect(() => engine.chooseMove(disguise(leastCount), table({ p1: 'AH', p2: 'KS' }), 'p1')).toThrow(/No distilled strategy for mystery/);
  });
});

describe('LlmClient', () => {
  test('the prompt shows your hand, the numbered legal moves and the rules, but not opponents\' cards', () => {
    const state = table({ p1: 'JK 2C', p2: 'KS QS' });
    const { request, legalMoves } = new LlmClient(new MockMoveModel()).buildRequest(leastCount, state, 'p1');
    expect(legalMoves).toEqual([{ type: 'show' }, { type: 'draw', source: 'stock' }, { type: 'draw', source: 'discard' }]);
    expect(request.moveCount).toBe(3);
    expect(request.prompt).toContain('0: {"type":"show"}\n1: {"type":"draw","source":"stock"}');
    expect(request.prompt).toContain('"JK#0"');
    expect(request.prompt).toContain('scores 10 or less');
    expect(request.prompt).not.toContain('KS#0');
    expect(request.prompt).not.toContain('QS#0');
  });

  test('maps the chosen index to a legal move and rejects an out-of-range index', async () => {
    const state = table({ p1: 'JK 2C', p2: 'KS' });
    const signal = new AbortController().signal;
    await expect(new LlmClient(new MockMoveModel({ choose: 1 })).chooseMove(leastCount, state, 'p1', signal)).resolves.toEqual({
      move: { type: 'draw', source: 'stock' },
      reasoning: 'mock picked move 1',
    });
    await expect(new LlmClient(new MockMoveModel({ choose: 7 })).chooseMove(leastCount, state, 'p1', signal)).rejects.toThrow(
      'Model chose move 7, but only 0-2 exist',
    );
  });

  test('parses only well-formed replies', () => {
    expect(parseMoveReply('{"reasoning":"x","chosen_move_index":2}')).toEqual({ reasoning: 'x', chosen_move_index: 2 });
    expect(() => parseMoveReply('{"reasoning":"x","chosen_move_index":"2"}')).toThrow(/Malformed/);
    expect(() => parseMoveReply('not json')).toThrow();
  });
});

describe('AnthropicMoveModel', () => {
  const request = { system: 'sys', prompt: 'play', moveCount: 2 };
  const stubClient = (response: object) => {
    const create = jest.fn().mockResolvedValue(response);
    return { create, client: { beta: { messages: { create } } } as unknown as Anthropic };
  };

  test('sends a structured-output request with the abort signal and parses the reply', async () => {
    const { create, client } = stubClient({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '{"reasoning":"shed the king","chosen_move_index":1}' }],
    });
    const signal = new AbortController().signal;
    const reply = await new AnthropicMoveModel({ client }).complete(request, signal);
    expect(reply).toEqual({ reasoning: 'shed the king', chosen_move_index: 1 });
    const [params, options] = create.mock.calls[0];
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      system: 'sys',
      messages: [{ role: 'user', content: 'play' }],
      fallbacks: 'default',
      betas: ['server-side-fallback-2026-07-01'],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: MOVE_REPLY_SCHEMA } },
    });
    expect(options.signal).toBe(signal);
  });

  test('turns a refusal into an error so the director falls back', async () => {
    const { client } = stubClient({ stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] });
    await expect(new AnthropicMoveModel({ client }).complete(request, new AbortController().signal)).rejects.toThrow(/declined.*cyber/);
  });
});

describe('AiDirector', () => {
  const lowHand = () => table({ p1: 'JK 2C', p2: 'KS QS 2D' });

  test('offline mode plays from the distilled heuristics', async () => {
    const director = new AiDirector(leastCount, { seed: 1, logger: quiet });
    const decision = await director.getNextMove(lowHand());
    expect(decision).toMatchObject({ move: { type: 'show' }, tier: 'distilled', fallbackReasons: [] });
    expect(decision.candidates?.[0]).toMatchObject({ move: { type: 'show' }, forced: true });
  });

  test('online mode uses the LLM move when it is legal', async () => {
    const model = new MockMoveModel({ choose: 1 });
    const director = new AiDirector(leastCount, { llm: new LlmClient(model), seed: 1, logger: quiet });
    const decision = await director.getNextMove(lowHand());
    expect(decision).toMatchObject({ move: { type: 'draw', source: 'stock' }, tier: 'llm', reasoning: 'mock picked move 1' });
    expect(model.calls).toBe(1);
    expect(quiet.warn).not.toHaveBeenCalled();
  });

  test('offline mode never calls the LLM even if one is configured', async () => {
    const model = new MockMoveModel();
    const director = new AiDirector(leastCount, { llm: new LlmClient(model), mode: 'offline', logger: quiet });
    expect((await director.getNextMove(lowHand())).tier).toBe('distilled');
    expect(model.calls).toBe(0);
  });

  test.each([
    ['an illegal choice', new MockMoveModel({ choose: 42 }), /only 0-2 exist/],
    ['a network error', new MockMoveModel({ fail: new Error('ECONNRESET') }), /ECONNRESET/],
  ])('falls back to the distilled engine on %s and logs a warning', async (_, model, reason) => {
    const director = new AiDirector(leastCount, { llm: new LlmClient(model), seed: 1, logger: quiet });
    const decision = await director.getNextMove(lowHand());
    expect(decision.tier).toBe('distilled');
    expect(decision.fallbackReasons[0]).toMatch(reason);
    expect(quiet.warn).toHaveBeenCalledWith(expect.stringContaining('offline fallback for p1'));
  });

  test('a slow LLM is cut off at the timeout', async () => {
    const director = new AiDirector(leastCount, {
      llm: new LlmClient(new MockMoveModel({ delayMs: 2000 })),
      timeoutMs: 50,
      logger: quiet,
    });
    const started = Date.now();
    const decision = await director.getNextMove(lowHand());
    expect(Date.now() - started).toBeLessThan(1000);
    expect(decision.tier).toBe('distilled');
    expect(decision.fallbackReasons[0]).toBe('LLM unavailable: no answer within 50 ms');
  });

  test('falls through to the safety net when the distilled engine has no strategy', async () => {
    const mystery = disguise(leastCount);
    const state = table({ p1: '7H 7S KC AS', p2: 'KS' }, { phase: 'discard' });
    const decision = await new AiDirector(mystery, { logger: quiet }).getNextMove(state);
    expect(decision.tier).toBe('safety-net');
    expect(decision.fallbackReasons).toEqual(['Distilled engine failed: No distilled strategy for mystery']);
    expect(leastCount.isValidMove(state, 'p1', decision.move).ok).toBe(true);
  });

  test.each([
    ['Least Count', leastCount, ['a', 'b', 'c']],
    ['Rummy', rummy, ['a', 'b']],
  ] as const)('%s: offline director games stay legal from deal to finish', async (_, rules, players) => {
    const engine = new GameEngine<DrawDiscardState, unknown>(rules as GameRules<DrawDiscardState, unknown>, players, 11);
    const director = new AiDirector(engine.rules, { seed: 11, logger: quiet });
    for (let i = 0; i < 300 && !engine.isGameOver(); i++) {
      const decision = await director.playTurn(engine);
      expect(decision.tier).toBe('distilled');
    }
    expect(engine.history.length).toBeGreaterThan(0);
  });

  test('refuses to move once the game is over', async () => {
    const end = leastCount.applyMove(lowHand(), 'p1', { type: 'show' } as LeastCountMove, new Rng(1));
    await expect(new AiDirector(leastCount, { logger: quiet }).getNextMove(end)).rejects.toThrow(/game is over/);
  });
});
