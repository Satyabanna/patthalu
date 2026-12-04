import { AiDirector } from '../src/ai/AiDirector';
import { LlmClient } from '../src/ai/LlmClient';
import { MockMoveModel } from '../src/ai/MockMoveModel';
import { describeMove, moveAliases, normaliseInput } from '../src/cli/describe';
import { CliIO, playSession } from '../src/cli/PlaySession';
import { DrawDiscardState } from '../src/core/DrawDiscard';
import { GameRules } from '../src/core/RulesInterface';
import { LeastCountRules } from '../src/variants/LeastCount';
import { RummyRules } from '../src/variants/Rummy';
import { TeenPattiRules } from '../src/variants/TeenPatti';
import { table } from './helpers';

type AnyRules = GameRules<unknown, unknown>;
const leastCount = new LeastCountRules() as AnyRules;
const rummy = new RummyRules() as AnyRules;
const quiet = { warn: () => {} };

/** Scripted terminal: answers come from `answers` in order, then `rest` forever (capped to avoid hangs). */
function scripted(answers: string[], rest = '1') {
  const lines: string[] = [];
  let asked = 0;
  const io: CliIO = {
    print: (line = '') => lines.push(line),
    ask: async () => (++asked > 500 ? 'q' : (answers.shift() ?? rest)),
  };
  return { io, output: () => lines.join('\n') };
}

describe('move descriptions and shortcuts', () => {
  const state = table({ p1: '7H 7S KC', p2: 'KS' }, { phase: 'discard' });

  test('describes moves in plain words', () => {
    expect(describeMove(leastCount, state, { type: 'discard', cardIds: ['7H#0', '7S#0'] })).toBe('Discard 7H 7S (-14 pts)');
    expect(describeMove(leastCount, table({ p1: 'AS', p2: 'KS' }), { type: 'draw', source: 'discard' })).toBe(
      'Pick up 5D from the discard pile',
    );
    expect(describeMove(rummy, state, { type: 'declare', cardId: 'KC#0' })).toBe('Declare, discarding KC');
  });

  test('typed card codes match regardless of order and case', () => {
    expect(moveAliases(leastCount, state, { type: 'discard', cardIds: ['7H#0', '7S#0'] })).toContain(normaliseInput('7S  7h'));
    expect(moveAliases(leastCount, state, { type: 'declare', cardId: 'KC#0' })).toContain(normaliseInput('DECLARE kc'));
  });
});

describe('play session', () => {
  test('plays a full Least Count game against the offline AI and shows its thinking', async () => {
    const { io, output } = scripted([]);
    const director = new AiDirector(leastCount, { seed: 4, logger: quiet });
    const result = await playSession(io, { rules: leastCount, director, opponents: 2, seed: 4 });
    expect(result.quit).toBe(false);
    expect(Object.keys(result.scores!)).toEqual(['you', 'ai1', 'ai2']);
    const text = output();
    expect(text).toContain('Your hand:');
    expect(text).toContain('[offline brain]');
    expect(text).toContain('weighed:');
    expect(text).toContain('=== Round over');
  });

  test('accepts shortcuts, explains bad input, and offers help', async () => {
    const { io, output } = scripted(['nonsense', 'h', 's', 'q']);
    const director = new AiDirector(leastCount, { seed: 1, logger: quiet });
    const result = await playSession(io, { rules: leastCount, director, opponents: 1, seed: 1 });
    expect(result).toEqual({ quit: true, scores: null });
    const text = output();
    expect(text).toContain(`"nonsense" isn't one of your moves`);
    expect(text).toContain('s = draw from stock');
    expect(text).toMatch(/You drew \S+\./);
    expect(text).toContain('Game abandoned.');
  });

  test('shows the LLM reasoning when Claude (here a mock) is playing', async () => {
    const { io, output } = scripted(['s', '1', 'q']);
    const director = new AiDirector(leastCount, { llm: new LlmClient(new MockMoveModel({ choose: 1 })), seed: 2, logger: quiet });
    await playSession(io, { rules: leastCount, director, opponents: 1, seed: 2 });
    expect(output()).toMatch(/ai1 \[Claude\]: (Draws from the stock|Pick up \S+ from the discard pile)/);
    expect(output()).toContain('thinking: mock picked move 1');
    expect(output()).not.toContain('fell back');
  });

  test('Teen Patti: play blind, look, and finish the round', async () => {
    const teenPatti = new TeenPattiRules() as AnyRules;
    const { io, output } = scripted(['c', 'see'], 'c');
    const result = await playSession(io, { rules: teenPatti, director: new AiDirector(teenPatti, { seed: 3, logger: quiet }), opponents: 2, seed: 3 });
    expect(result.quit).toBe(false);
    const text = output();
    expect(text).toContain('Your cards: (playing blind)');
    expect(text).toMatch(/Your cards: \S+ \S+ \S+  -> /);
    expect(text).toMatch(/=== Round over: .* won the pot of \d+/);
    expect(text).toContain('ai1 [offline brain]');
  });

  test("fair mode hides the AI's thinking", async () => {
    const { io, output } = scripted([]);
    await playSession(io, { rules: leastCount, director: new AiDirector(leastCount, { seed: 4, logger: quiet }), opponents: 2, seed: 4, showThinking: false });
    expect(output()).toContain('[offline brain]');
    expect(output()).not.toContain('weighed:');
  });

  test('Rummy shows your best arrangement and the points at stake', async () => {
    const { io, output } = scripted(['q']);
    await playSession(io, { rules: rummy, director: new AiDirector(rummy, { logger: quiet }), opponents: 1, seed: 5 });
    expect(output()).toContain('Best arrangement:');
    expect(output()).toContain('Points if someone declares now:');
  });
});
