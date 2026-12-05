import type { Side } from './games';

export type PointGame = 'navakankari' | 'tigers-and-goats';
export type PointAction = { type: 'point'; to: number; from?: number };
type Coord = [number, number];
type Position = Side | null;
export interface PointState {
  game: PointGame;
  points: Position[];
  turn: Side;
  reserve: [number, number];
  capture: boolean;
  taken: number;
  last: [number | null, number];
  positions: string[];
  outcome: Side | 'draw' | null;
}
interface Graph {
  coordinates: Coord[];
  lines: number[][];
  neighbors: number[][];
  spans: [number, number, number][];
}
const other = (side: Side): Side => side === 0 ? 1 : 0;

function graph(coordinates: Coord[], lines: number[][]): Graph {
  const neighbors: number[][] = coordinates.map(() => []);
  const spans: Graph['spans'] = [];
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const from = line[i - 1], to = line[i];
      neighbors[from].push(to);
      neighbors[to].push(from);
      if (i + 1 < line.length) spans.push([from, to, line[i + 1]], [line[i + 1], to, from]);
    }
  }
  return { coordinates, lines, neighbors, spans };
}

const RING_MILLS = [0, 8, 16].flatMap((ring) => [0, 2, 4, 6].map((start) =>
  [ring + start, ring + start + 1, ring + (start + 2) % 8]));
export const MILLS = [...RING_MILLS, ...[1, 3, 5, 7].map((point) => [point, point + 8, point + 16])];

const morris = graph([41, 28, 15].flatMap((radius): Coord[] => {
  const lo = 50 - radius, hi = 50 + radius;
  return [[lo, lo], [50, lo], [hi, lo], [hi, 50], [hi, hi], [50, hi], [lo, hi], [lo, 50]];
}), MILLS);

const tigers = graph([
  [50, 8],
  ...[31, 50, 69].flatMap((y): Coord[] => [[6, y], ...[-.44, -.16, .16, .44].map((d): Coord => [50 + (y - 8) * d, y]), [94, y]]),
  ...[-.44, -.16, .16, .44].map((d): Coord => [50 + 81 * d, 89]),
], [
  [1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12], [13, 14, 15, 16, 17, 18], [19, 20, 21, 22],
  [1, 7, 13], [6, 12, 18], ...[0, 1, 2, 3].map((i) => [0, 2 + i, 8 + i, 14 + i, 19 + i]),
]);

export const POINT_BOARDS = { navakankari: morris, 'tigers-and-goats': tigers };
const encode = (state: PointState) => state.turn + ':' + state.points.map((piece) => piece ?? '.').join('');

export function isPointGame(game: string): game is PointGame {
  return game === 'navakankari' || game === 'tigers-and-goats';
}

export function startPoints(game: PointGame): PointState {
  const points: Position[] = POINT_BOARDS[game].coordinates.map(() => null);
  if (game === 'tigers-and-goats') for (const point of [0, 3, 4]) points[point] = 1;
  const state: PointState = {
    game, points, turn: 0, reserve: game === 'navakankari' ? [9, 9] : [15, 0],
    capture: false, taken: 0, last: [null, -1], positions: [], outcome: null,
  };
  return { ...state, positions: [encode(state)] };
}

export function millAt(points: Position[], at: number, side: Side): boolean {
  return MILLS.some((line) => line.includes(at) && line.every((index) => points[index] === side));
}

export function pointMoves(state: PointState): PointAction[] {
  if (state.outcome !== null) return [];
  const { points, turn } = state;
  const board = POINT_BOARDS[state.game];
  const to = (index: number): PointAction => ({ type: 'point', to: index });
  const own = points.flatMap((piece, i) => piece === turn ? [i] : []);
  const vacant = points.flatMap((piece, i) => piece === null ? [i] : []);
  if (state.capture) {
    const opponents = points.flatMap((piece, i) => piece === other(turn) ? [i] : []);
    const outside = opponents.filter((i) => !millAt(points, i, other(turn)));
    return (outside.length ? outside : opponents).map(to);
  }
  if (state.reserve[turn] > 0) return vacant.map(to);
  const flying = state.game === 'navakankari' && own.length === 3;
  const steps = own.flatMap((from) => (flying ? vacant : board.neighbors[from].filter((i) => points[i] === null))
    .map((index): PointAction => ({ type: 'point', from, to: index })));
  if (state.game !== 'tigers-and-goats' || turn === 0) return steps;
  const jumps = board.spans.flatMap(([from, over, dest]): PointAction[] => points[from] === 1 && points[over] === 0 && points[dest] === null
    ? [{ type: 'point', from, to: dest }] : []);
  return [...jumps, ...steps];
}

export function advancePoints(state: PointState, action: PointAction): PointState {
  const { turn, capture, game } = state;
  const { from, to } = action;
  const points = state.points.slice();
  const reserve: PointState['reserve'] = [...state.reserve];
  let taken = state.taken;
  let irreversible = false;
  if (capture) {
    points[to] = null;
    irreversible = true;
  } else {
    points[to] = turn;
    if (from === undefined) {
      reserve[turn]--;
      irreversible = true;
    } else {
      points[from] = null;
      if (game === 'tigers-and-goats' && turn === 1) {
        const jump = tigers.spans.find(([origin, , dest]) => origin === from && dest === to);
        if (jump) {
          points[jump[1]] = null;
          taken++;
          irreversible = true;
        }
      }
    }
  }
  let next: PointState = { ...state, points, reserve, taken, last: [from ?? null, to], capture: false, positions: irreversible ? [] : state.positions };
  if (game === 'navakankari' && !capture && millAt(points, to, turn) && points.includes(other(turn))) return { ...next, capture: true };
  next = { ...next, turn: other(turn) };
  if (game === 'navakankari' && next.reserve[next.turn] === 0
    && (next.points.filter((piece) => piece === next.turn).length < 3 || !pointMoves(next).length)) return { ...next, outcome: turn };
  if (game === 'tigers-and-goats') {
    if (taken >= 5) return { ...next, outcome: 1 };
    if (next.turn === 1 && !pointMoves(next).length) return { ...next, outcome: 0 };
    if (next.turn === 0 && !pointMoves(next).length) next = { ...next, turn: 1 };
  }
  const key = encode(next);
  const positions = [...next.positions, key];
  if (positions.length >= 101 || positions.filter((position) => position === key).length >= 3) return { ...next, positions, outcome: 'draw' };
  return { ...next, positions };
}

export function applyPointAction(state: PointState, action: { type: unknown }): PointState | null {
  if (action.type !== 'point' || !('to' in action)) return null;
  const from = 'from' in action ? action.from : undefined;
  const legal = pointMoves(state).find((move) => move.to === action.to && move.from === from);
  return legal ? advancePoints(state, legal) : null;
}
