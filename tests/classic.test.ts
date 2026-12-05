import { advanceDots, BOX_EDGES, Checkers, checkerMoves, Dots } from '../src/arena/classic';
import { applyArena, arenaTurn, startArena } from '../src/arena/games';
import { chooseArenaMove } from '../src/arena/bots';

describe('Classic Station games', () => {
  test('Checkers requires a capture, continues the same piece, and crowns at the end of the turn', () => {
    const state = startArena('checkers') as Checkers;
    state.pieces.fill(null);
    state.pieces[49] = 'r';
    state.pieces[40] = 'r';
    state.pieces[42] = 'b';
    state.pieces[28] = 'b';
    state.pieces[14] = 'b';
    state.pieces[12] = 'b';
    expect(checkerMoves(state)).toEqual([{ from: 49, to: 35, capture: 42 }]);
    expect(applyArena(state, { type: 'checker', from: 40, to: 33 })).toBeNull();
    const first = applyArena(state, { type: 'checker', from: 49, to: 35 }) as Checkers;
    expect(first.chain).toBe(35);
    expect(arenaTurn(first)).toBe(0);
    const next = applyArena(first, { type: 'checker', from: 35, to: 21 }) as Checkers;
    const another = applyArena(next, { type: 'checker', from: 21, to: 7 }) as Checkers;
    expect(another.pieces[7]).toBe('R');
    expect(another.chain).toBeNull();
    expect(arenaTurn(another)).toBe(1);
  });

  test('Checkers recognizes a repeated position as a draw', () => {
    let state = startArena('checkers') as Checkers;
    state.pieces.fill(null);
    state.pieces[56] = 'R';
    state.pieces[7] = 'B';
    state.positions = ['0' + state.pieces.map((piece) => piece ?? '.').join('')];
    for (let repeat = 0; repeat < 2; repeat++) {
      for (const [from, to] of [[56, 49], [7, 14], [49, 56], [14, 7]]) {
        state = applyArena(state, { type: 'checker', from, to }) as Checkers;
      }
    }
    expect(state.outcome).toBe('draw');
  });

  test('Dots & Boxes awards both boxes completed by one edge and retains the turn', () => {
    const state = startArena('dots-and-boxes') as Dots;
    const shared = BOX_EDGES[0].find((edge) => BOX_EDGES[1].includes(edge))!;
    for (const edge of [...BOX_EDGES[0], ...BOX_EDGES[1]]) if (edge !== shared) state.edges[edge] = 1;
    expect(chooseArenaMove(state, 'challenge')?.action).toEqual({ type: 'edge', index: shared });
    const next = advanceDots(state, shared);
    expect(next.boxes.slice(0, 2)).toEqual([0, 0]);
    expect(next.turn).toBe(0);
    expect(applyArena(next, { type: 'edge', index: shared })).toBeNull();
  });

  test('Snakes & Ladders resolves climbs, slides, and an exact finish for a four-player race', () => {
    const start = startArena('snakes-and-ladders', 4);
    if (start.game !== 'snakes-and-ladders') throw new Error('Expected Snakes & Ladders');
    const action = { type: 'race-roll' } as const;
    expect(applyArena(start, action, () => 0.5)).toMatchObject({ squares: [14, 0, 0, 0], turn: 1 });
    expect(applyArena({ ...start, squares: [0, 0, 0, 16], turn: 3 }, action, () => 0)).toMatchObject({ squares: [0, 0, 0, 7], turn: 0 });
    const nearFinish = { ...start, squares: [98, 0, 0, 0] };
    expect(applyArena(nearFinish, action, () => 0.99)).toMatchObject({ squares: [98, 0, 0, 0], outcome: null });
    expect(applyArena(nearFinish, action, () => 0.2)).toMatchObject({ squares: [100, 0, 0, 0], outcome: 0 });
  });
});
