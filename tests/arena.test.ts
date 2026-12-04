import { applyArena, arenaOutcome, arenaTurn, gridTargets, startArena } from '../src/arena/games';
import { chooseArenaMove } from '../src/arena/bots';

describe('Station games', () => {
  test('validates Chess moves and detects checkmate from match history', () => {
    let state = startArena('chess');
    expect(applyArena(state, { type: 'chess', from: 'e2', to: 'e5' })).toBeNull();
    for (const [from, to] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]) {
      state = applyArena(state, { type: 'chess', from, to })!;
    }
    expect(arenaOutcome(state)).toBe(1);
    expect(applyArena(state, { type: 'chess', from: 'e1', to: 'f2' })).toBeNull();
  });

  test('passes blocked Ludo rolls, offers legal tokens after a six, and keeps the bonus turn', () => {
    let state = startArena('ludo', 4);
    expect(applyArena(state, { type: 'token', index: 0 })).toBeNull();
    state = applyArena(state, { type: 'roll' }, () => 0)!;
    expect(arenaTurn(state)).toBe(1);
    state = applyArena(state, { type: 'roll' }, () => 5 / 6)!;
    expect(state.game === 'ludo' && state.board.legalMoves).toHaveLength(4);
    state = applyArena(state, { type: 'token', index: 0 })!;
    expect(arenaTurn(state)).toBe(1);
    expect(state.game === 'ludo' && state.board.players[1].tokens[0].progress).toBe(0);
  });

  test('Ludo reaches a winner with the configured rules and two seats', () => {
    let state = startArena('ludo');
    let seed = 7;
    const rng = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 2 ** 32;
    for (let step = 0; step < 1000 && arenaOutcome(state) === null; step++) {
      if (state.game !== 'ludo') throw new Error('Expected Ludo');
      const move = state.board.legalMoves.at(-1);
      state = applyArena(state, move ? { type: 'token', index: move.tokenId } : { type: 'roll' }, rng)!;
      expect(state).not.toBeNull();
    }
    expect([0, 1]).toContain(arenaOutcome(state));
  });

  test('recognizes wins, full-board draws, and occupied squares', () => {
    let tic = startArena('tic-tac-toe');
    for (const index of [0, 3, 1, 4, 2]) tic = applyArena(tic, { type: 'cell', index })!;
    expect(arenaOutcome(tic)).toBe(0);
    let draw = startArena('tic-tac-toe');
    for (const index of [0, 1, 2, 4, 3, 5, 7, 6, 8]) draw = applyArena(draw, { type: 'cell', index })!;
    expect(arenaOutcome(draw)).toBe('draw');
    let four = startArena('four-in-a-row');
    for (const index of [0, 1, 0, 1, 0, 1, 0]) four = applyArena(four, { type: 'cell', index })!;
    expect(arenaOutcome(four)).toBe(0);
  });

  test('flips Reversi counters and handles passes through the end of a match', () => {
    let state = startArena('reversi');
    let repeatedTurn = false;
    for (let move = 0; move < 64 && arenaOutcome(state) === null; move++) {
      if (state.game !== 'reversi') throw new Error('Expected Reversi');
      const target = gridTargets(state)[0];
      const previous = arenaTurn(state);
      state = applyArena(state, { type: 'cell', index: target })!;
      if (move === 0 && state.game === 'reversi') expect(state.cells[27]).toBe(0);
      if (arenaOutcome(state) === null && arenaTurn(state) === previous) repeatedTurn = true;
    }
    expect(arenaOutcome(state)).not.toBeNull();
    expect(repeatedTurn).toBe(true);
  });
});

describe('Station opponents', () => {
  test('Chess finds mate in one at both difficulty levels', () => {
    let state = startArena('chess');
    for (const [from, to] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4']]) {
      state = applyArena(state, { type: 'chess', from, to })!;
    }
    for (const difficulty of ['standard', 'challenge'] as const) {
      const move = chooseArenaMove(state, difficulty);
      expect(move?.action).toMatchObject({ type: 'chess', from: 'd8', to: 'h4' });
      expect(chooseArenaMove(applyArena(state, move?.action)!, difficulty)).toBeNull();
    }
  });

  test('Four in a Row blocks an immediate loss', () => {
    let state = startArena('four-in-a-row');
    for (const index of [0, 1, 0, 2, 0]) state = applyArena(state, { type: 'cell', index })!;
    expect(chooseArenaMove(state, 'standard')?.action).toEqual({ type: 'cell', index: 0 });
  });

  test('Challenge Tic-Tac-Toe cannot lose from the starting position', () => {
    const visit = (state: ReturnType<typeof startArena>): void => {
      expect(arenaOutcome(state)).not.toBe(0);
      if (state.game !== 'tic-tac-toe' || arenaOutcome(state) !== null) return;
      if (arenaTurn(state) === 1) {
        visit(applyArena(state, chooseArenaMove(state, 'challenge')?.action)!);
      } else {
        for (const index of gridTargets(state)) visit(applyArena(state, { type: 'cell', index })!);
      }
    };
    visit(startArena('tic-tac-toe'));
  });

  test('Reversi prioritizes an available corner', () => {
    const state = startArena('reversi');
    if (state.game !== 'reversi') throw new Error('Expected Reversi');
    state.cells[1] = 1;
    state.cells[2] = 0;
    expect(chooseArenaMove(state, 'standard')?.action).toEqual({ type: 'cell', index: 0 });
  });

  test('Ludo requests a roll without choosing the result and then selects a legal token', () => {
    const state = startArena('ludo', 4);
    for (const difficulty of ['standard', 'challenge'] as const) {
      const roll = chooseArenaMove(state, difficulty);
      expect(roll?.action).toEqual({ type: 'roll' });
      const next = applyArena(state, roll?.action, () => 5 / 6)!;
      const token = chooseArenaMove(next, difficulty, () => 0);
      expect(token?.action.type).toBe('token');
      expect(applyArena(next, token?.action)).not.toBeNull();
    }
  });
});
