import { DrawDiscardState } from '../src/core/DrawDiscard';
import { GameRules } from '../src/core/RulesInterface';
import { fuzz, replay } from '../src/sandbox/Fuzzer';
import { LeastCountMove, LeastCountRules } from '../src/variants/LeastCount';
import { RummyRules } from '../src/variants/Rummy';
import { TeenPattiRules } from '../src/variants/TeenPatti';
import { cardsInPlay } from './helpers';

type LcRules = GameRules<DrawDiscardState, LeastCountMove>;
const leastCount = new LeastCountRules();

/** The real rules with some methods swapped out, to plant bugs the fuzzer must catch. */
function withBug(overrides: Partial<LcRules>): LcRules {
  return new Proxy(leastCount, {
    get: (target, key) => (key in overrides ? overrides[key as keyof LcRules] : Reflect.get(target, key)),
  });
}

const small = { roots: 6, depth: 3, maxNodes: 200, junkPerNode: 4 };

describe('fuzzer on the real rules', () => {
  test.each([
    // 13-card hands rarely get down to 10 inside the node budget; a looser show limit still reaches round ends.
    ['Least Count', new LeastCountRules({ showThreshold: 60 })],
    ['Rummy', new RummyRules()],
    ['Teen Patti', new TeenPattiRules()],
  ] as const)('%s: no violations, and finished games are reached', (_, rules) => {
    const report = fuzz(rules as GameRules<unknown, unknown>, { ...small, roots: 10, maxNodes: 400 });
    expect(report.violations).toEqual([]);
    expect(report.nodes).toBeGreaterThan(50);
    expect(report.terminalNodes).toBeGreaterThan(0);
    expect(report.junkTried).toBeGreaterThan(100);
  });

  test('is deterministic for a seed', () => {
    expect(fuzz(leastCount, { ...small, seed: 3 })).toEqual(fuzz(leastCount, { ...small, seed: 3 }));
  });
});

describe('fuzzer catches planted bugs', () => {
  const checks = (rules: LcRules) => new Set(fuzz(rules, small).violations.map((v) => v.check));

  test('a move that loses a card', () => {
    const buggy = withBug({
      applyMove: (s, p, m, r) => {
        const next = leastCount.applyMove(s, p, m, r);
        if (m.type === 'discard') next.stock.pop();
        return next;
      },
    });
    expect(checks(buggy)).toContain('cards');
  });

  test('a move that mutates its input', () => {
    const buggy = withBug({
      applyMove: (s, p, m, r) => {
        s.stock.reverse();
        return leastCount.applyMove(s, p, m, r);
      },
    });
    expect(checks(buggy)).toContain('no-mutation');
  });

  test('a validator that waves everything through', () => {
    expect(checks(withBug({ isValidMove: () => ({ ok: true }) }))).toContain('junk');
  });

  test("a view that leaks opponents' hands", () => {
    const buggy = withBug({ playerView: (s, p) => ({ ...leastCount.playerView(s, p), everyone: s.seats }) });
    expect(checks(buggy)).toContain('hidden-info');
  });

  test('a violation replays to the same broken state', () => {
    const buggy = withBug({
      applyMove: (s, p, m, r) => {
        const next = leastCount.applyMove(s, p, m, r);
        if (m.type === 'discard') next.stock.pop();
        return next;
      },
    });
    const violation = fuzz(buggy, small).violations.find((v) => v.check === 'cards')!;
    const reproduced = replay(buggy, violation);
    expect(cardsInPlay(reproduced)).toBeLessThan(53);
    expect(replay(buggy, violation)).toEqual(reproduced);
  });
});
