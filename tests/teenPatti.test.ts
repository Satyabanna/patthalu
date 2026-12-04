import { DistilledEngine } from '../src/ai/DistilledEngine';
import { Rng } from '../src/core/Rng';
import { TeenPattiMove, TeenPattiRules, TeenPattiState } from '../src/variants/TeenPatti';
import { compareHands, evaluateThreeCard, handPercentile } from '../src/variants/ThreeCardHands';
import { cards } from './helpers';

const rules = new TeenPattiRules();
const hand = (codes: string) => evaluateThreeCard(cards(codes));

/** A table mid-round: hands by seat, everyone blind with nothing bet unless overridden. */
function tp(hands: string[], opts: Partial<Pick<TeenPattiState, 'pot' | 'stake' | 'turn'>> & { seen?: boolean[]; packed?: boolean[]; bets?: number[] } = {}): TeenPattiState {
  return {
    seats: hands.map((h, i) => ({
      id: `p${i + 1}`,
      hand: cards(h),
      seen: opts.seen?.[i] ?? false,
      packed: opts.packed?.[i] ?? false,
      contributed: 1,
      bets: opts.bets?.[i] ?? 0,
    })),
    stock: [],
    pot: opts.pot ?? hands.length,
    stake: opts.stake ?? 1,
    turn: opts.turn ?? 0,
    phase: 'betting',
    result: null,
  };
}

const play = (state: TeenPattiState, move: TeenPattiMove) => {
  const player = rules.currentPlayer(state)!;
  expect(rules.isValidMove(state, player, move)).toEqual({ ok: true });
  return rules.applyMove(state, player, move);
};

describe('hand ranking', () => {
  test('trail > pure sequence > sequence > color > pair > high card', () => {
    const ladder = ['2S 3D 5H', '2S 2D 5H', '2H 5H 9H', '2S 3D 4H', '2H 3H 4H', '2S 2D 2H'];
    expect(ladder.map((h) => hand(h).category)).toEqual(['high-card', 'pair', 'color', 'sequence', 'pure-sequence', 'trail']);
    for (let i = 1; i < ladder.length; i++) expect(compareHands(hand(ladder[i]), hand(ladder[i - 1]))).toBeGreaterThan(0);
  });

  test('A-2-3 is the top run, then A-K-Q, then K-Q-J (rulebook p. 17)', () => {
    expect(compareHands(hand('AS 2D 3H'), hand('AS KD QH'))).toBeGreaterThan(0);
    expect(compareHands(hand('AS KD QH'), hand('KS QD JH'))).toBeGreaterThan(0);
    expect(compareHands(hand('AH 2H 3H'), hand('AS KS QS'))).toBeGreaterThan(0);
    expect(compareHands(hand('2S 2H 2D'), hand('AH 2H 3H'))).toBeGreaterThan(0);
    expect(hand('KS AD 2H').category).toBe('high-card');
  });

  test('ties break on pair rank, then kicker, then high cards in order', () => {
    expect(compareHands(hand('KS KD 2H'), hand('QS QD AH'))).toBeGreaterThan(0);
    expect(compareHands(hand('KS KD AH'), hand('KC KH QH'))).toBeGreaterThan(0);
    expect(compareHands(hand('AS KD JH'), hand('AC QD JC'))).toBeGreaterThan(0);
    expect(compareHands(hand('AS KD JH'), hand('AC KH JD'))).toBe(0);
  });

  test('percentiles span the deck: 2-3-5 offsuit near 0, A-A-A near 1', () => {
    expect(handPercentile(cards('2S 3D 5H'))).toBeLessThan(0.01);
    expect(handPercentile(cards('AS AD AH'))).toBeGreaterThan(0.999);
    expect(handPercentile(cards('2S 2D 3H'))).toBeGreaterThan(handPercentile(cards('AS KD JH')));
  });
});

describe('Teen Patti rules', () => {
  test('everyone antes the boot and starts blind with three cards', () => {
    const state = rules.setup(['a', 'b', 'c'], new Rng(1));
    expect(state.pot).toBe(3);
    expect(state.seats.map((s) => [s.hand.length, s.seen, s.contributed])).toEqual([
      [3, false, 1],
      [3, false, 1],
      [3, false, 1],
    ]);
    expect(rules.allCards(state)).toHaveLength(52);
  });

  test('blind pays the stake, seen pays double, raise doubles the stake', () => {
    let state = tp(['2S 3D 5H', 'KS KD 2H', '4C 9D JH']);
    state = play(state, { type: 'chaal' });
    expect([state.pot, state.turn]).toEqual([4, 1]);
    state = play(state, { type: 'see' });
    expect(state.turn).toBe(1); // seeing keeps the turn
    state = play(state, { type: 'raise' });
    expect([state.stake, state.pot]).toEqual([2, 8]); // seen raise: stake 2, bets 4
    state = play(state, { type: 'chaal' });
    expect(state.pot).toBe(10); // blind chaal at stake 2
  });

  test('packed players are skipped and the last one standing takes the pot', () => {
    let state = tp(['2S 3D 5H', 'KS KD 2H', '4C 9D JH']);
    state = play(state, { type: 'pack' });
    state = play(state, { type: 'chaal' });
    expect(state.turn).toBe(2);
    state = play(state, { type: 'pack' });
    expect(state.result).toMatchObject({ winners: ['p2'], how: 'last-standing', scores: { p1: -1, p2: 2, p3: -1 } });
    expect(Object.values(state.result!.scores).reduce((a, b) => a + b, 0)).toBe(0);
  });

  test('show needs exactly two players, and a tie goes against whoever asked', () => {
    expect(rules.isValidMove(tp(['2S 3D 5H', 'KS KD 2H', '4C 9D JH']), 'p1', { type: 'show' }).ok).toBe(false);
    const tie = play(tp(['AS KD JH', 'AC KH JD']), { type: 'show' });
    expect(tie.result).toMatchObject({ winners: ['p2'], how: 'show', showRequestedBy: 'p1' });
    const win = play(tp(['2S 2D 2H', 'AC KH JD']), { type: 'show' });
    expect(win.result?.winners).toEqual(['p1']);
    expect(Object.keys(win.result!.revealed).sort()).toEqual(['p1', 'p2']);
  });

  test('reaching the pot limit shows every remaining hand; the best wins', () => {
    const state = play(tp(['2S 3D 5H', 'KS KD 2H', '4C 9D JH'], { pot: 1023 }), { type: 'chaal' });
    expect(state.result).toMatchObject({ winners: ['p2'], how: 'pot-limit' });
  });

  test('raises stop at the stake limit', () => {
    const state = tp(['2S 3D 5H', 'KS KD 2H'], { stake: 64 });
    expect(rules.isValidMove(state, 'p1', { type: 'raise' })).toEqual({ ok: false, reason: 'The stake is already at the limit (64)' });
  });

  test('a blind player cannot see their own cards; others never see them before the end', () => {
    const state = tp(['2S 3D 5H', 'KS KD 2H']);
    expect(rules.playerView(state, 'p1').you).toMatchObject({ seen: false, hand: null });
    expect(rules.hiddenFrom(state, 'p1').sort()).toEqual(['2S#0', '3D#0', '5H#0', '2H#0', 'KD#0', 'KS#0'].sort());
    const seen = play(state, { type: 'see' });
    expect(rules.playerView(seen, 'p1').you).toMatchObject({ seen: true, hand: ['2S#0', '3D#0', '5H#0'], hand_rank: 'high-card' });
    expect(JSON.stringify(rules.playerView(seen, 'p2'))).not.toContain('3D#0');
  });

  test('fallback: one blind bet, then look; pack high cards, show a pair heads-up', () => {
    expect(rules.fallbackMove(tp(['2S 3D 5H', 'KS KD 2H']), 'p1')).toEqual({ type: 'chaal' });
    expect(rules.fallbackMove(tp(['2S 3D 5H', 'KS KD 2H'], { bets: [1, 0] }), 'p1')).toEqual({ type: 'see' });
    expect(rules.fallbackMove(tp(['2S 3D 5H', 'KS KD 2H'], { seen: [true, false] }), 'p1')).toEqual({ type: 'pack' });
    expect(rules.fallbackMove(tp(['KS KD 2H', '2S 3D 5H'], { seen: [true, false] }), 'p1')).toEqual({ type: 'show' });
  });
});

describe('Teen Patti offline AI', () => {
  const ai = new DistilledEngine(new Rng(1));
  const best = (state: TeenPattiState) => ai.rank(rules, state, 'p1')[0].sort((a, b) => b.weight - a.weight)[0].move;

  test('a blind player decides without peeking at their cards', () => {
    const weak = ai.rank(rules, tp(['2S 3D 5H', 'KS KD 2H']), 'p1')[0];
    const strong = ai.rank(rules, tp(['AS AD AH', 'KS KD 2H']), 'p1')[0];
    expect(strong).toEqual(weak);
    expect(weak.map((c) => c.move.type)).not.toContain('pack');
  });

  test('after its blind rounds it looks', () => {
    expect(ai.chooseMove(rules, tp(['2S 3D 5H', 'KS KD 2H'], { bets: [2, 0] }), 'p1').move).toEqual({ type: 'see' });
  });

  test('plays a trail hard and folds rubbish against opponents who looked and kept betting', () => {
    expect(['show', 'raise']).toContain(best(tp(['AS AD AH', 'KS KD 2H'], { seen: [true, true], bets: [2, 2], pot: 20 })).type);
    const rubbish = tp(['2S 3D 5H', 'KS KD 2H', '4C 9D JH'], { seen: [true, true, true], bets: [2, 2, 2], pot: 12 });
    expect(best(rubbish)).toEqual({ type: 'pack' });
  });
});

describe('table buttons', () => {
  // Imported lazily so the engine tests above don't need the UI module.
  const { turnUi } = require('../ui/src/game/actions') as typeof import('../ui/src/game/actions');

  test('Raise says why it is off once the stake hits the limit', () => {
    const state = tp(['AS KS QS', '2H 3D 5C'], { stake: rules.options.maxStake });
    const ui = turnUi(rules as never, state, 'p1', [], null);
    const raise = ui.buttons.find((b) => b.id === 'raise')!;
    expect(raise.enabled).toBe(false);
    expect(raise.sub).toBe('max stake');
    expect(ui.hint).toMatch(/limit/);
    const open = turnUi(rules as never, tp(['AS KS QS', '2H 3D 5C']), 'p1', [], null);
    expect(open.buttons.find((b) => b.id === 'raise')!.enabled).toBe(true);
  });
});
