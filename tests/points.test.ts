import { chooseArenaMove } from '../src/arena/bots';
import { applyPointAction, pointMoves, startPoints } from '../src/arena/points';

const at = (to: number, from?: number) => ({ type: 'point' as const, to, from });

describe('Traditional point boards', () => {
  test('Navakankari grants a capture and protects pieces in a completed mill', () => {
    const opening = startPoints('navakankari');
    for (const point of [0, 1]) opening.points[point] = 0;
    for (const point of [8, 9, 10, 12]) opening.points[point] = 1;
    opening.reserve = [7, 5];
    const state = applyPointAction(opening, at(2))!;
    expect(state.capture).toBe(true);
    expect(state.turn).toBe(0);
    expect(applyPointAction(state, at(8))).toBeNull();
    expect(pointMoves(state).map((move) => move.to)).toEqual([12]);
    expect(applyPointAction(state, chooseArenaMove(state, 'challenge')!.action)).not.toBeNull();
    opening.points[12] = null;
    expect(pointMoves(applyPointAction(opening, at(2))!).map((move) => move.to)).toEqual([8, 9, 10]);
  });

  test('Navakankari permits a three-counter side to fly but blocks distant slides for four', () => {
    const state = startPoints('navakankari');
    state.reserve = [0, 0];
    for (const point of [0, 3, 6, 7]) state.points[point] = 0;
    expect(applyPointAction(state, at(16, 0))).toBeNull();
    state.points[7] = null;
    expect(pointMoves(state)).toContainEqual(at(16, 0));
  });

  test('Tigers jump straight, goats must finish placing, and the fifth capture wins', () => {
    const state = startPoints('tigers-and-goats');
    expect(state.points).toHaveLength(23);
    expect(pointMoves(state)).toHaveLength(20);
    const placed = applyPointAction(state, at(2))!;
    expect(placed.reserve).toEqual([14, 0]);
    expect(applyPointAction(placed, at(9, 0))).toBeNull();
    const capture = applyPointAction({ ...placed, taken: 4 }, at(8, 0))!;
    expect(capture.points[2]).toBeNull();
    expect(capture.points[8]).toBe(1);
    expect(capture.outcome).toBe(1);
    expect(chooseArenaMove(placed, 'challenge')?.action).toBeDefined();
  });

  test('Goats win on trapping all three tigers', () => {
    const state = startPoints('tigers-and-goats');
    for (const point of [1, 2, 5, 6, 9, 10, 11, 15, 16]) state.points[point] = 0;
    const result = applyPointAction(state, at(8))!;
    expect(result.outcome).toBe(0);
  });
});
