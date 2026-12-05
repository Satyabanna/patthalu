import type { Side } from './games';

type Piece = 'r' | 'R' | 'b' | 'B';
export interface Checkers {
  game: 'checkers'; pieces: (Piece | null)[]; turn: Side; chain: number | null;
  last: [number, number] | null; quiet: number; positions: string[]; outcome: Side | 'draw' | null;
}
export interface Dots {
  game: 'dots-and-boxes'; edges: (Side | null)[]; boxes: (Side | null)[]; turn: Side;
  last: number | null; outcome: Side | 'draw' | null;
}
export interface Snakes {
  game: 'snakes-and-ladders'; squares: number[]; turn: number;
  last: { player: number; roll: number; landed: number; finish: number } | null; outcome: number | null;
}
export type ClassicGame = Checkers['game'] | Dots['game'] | Snakes['game'];
export type ClassicState = Checkers | Dots | Snakes;
export type ClassicAction = { type: 'checker'; from: number; to: number } | { type: 'edge'; index: number } | { type: 'race-roll' };
export const sideOf = (piece: Piece): Side => piece.toLowerCase() === 'r' ? 0 : 1;
export const isKing = (piece: Piece) => piece === 'R' || piece === 'B';
const other = (side: Side): Side => side === 0 ? 1 : 0;
const positionKey = (pieces: Checkers['pieces'], turn: Side) => turn + pieces.map((piece) => piece ?? '.').join('');

export function startClassic(game: ClassicGame, seats: number): ClassicState {
  if (game === 'snakes-and-ladders') return { game, squares: Array(seats).fill(0), turn: 0, last: null, outcome: null };
  if (game === 'dots-and-boxes') return { game, edges: Array(24).fill(null), boxes: Array(9).fill(null), turn: 0, last: null, outcome: null };
  const pieces = Array.from({ length: 64 }, (_, i): Piece | null => {
    const row = Math.floor(i / 8);
    if ((row + i % 8) % 2 === 0) return null;
    return row < 3 ? 'b' : row > 4 ? 'r' : null;
  });
  return { game, pieces, turn: 0, chain: null, last: null, quiet: 0, positions: [positionKey(pieces, 0)], outcome: null };
}

export type CheckerMove = { from: number; to: number; capture?: number };
export function checkerMoves(state: Checkers): CheckerMove[] {
  if (state.outcome !== null) return [];
  const jumps: CheckerMove[] = [];
  const steps: CheckerMove[] = [];
  state.pieces.forEach((piece, from) => {
    if (!piece || sideOf(piece) !== state.turn || (state.chain !== null && state.chain !== from)) return;
    const row = Math.floor(from / 8);
    const col = from % 8;
    const directions = isKing(piece) ? [-1, 1] : state.turn === 0 ? [-1] : [1];
    for (const dy of directions) {
      for (const dx of [-1, 1]) {
        const r = row + dy, c = col + dx;
        if (r < 0 || r > 7 || c < 0 || c > 7) continue;
        const middle = r * 8 + c;
        const neighbor = state.pieces[middle];
        if (!neighbor) {
          if (state.chain === null) steps.push({ from, to: middle });
        } else if (sideOf(neighbor) !== state.turn) {
          const y = r + dy, x = c + dx;
          if (y >= 0 && y < 8 && x >= 0 && x < 8 && !state.pieces[y * 8 + x]) jumps.push({ from, to: y * 8 + x, capture: middle });
        }
      }
    }
  });
  return jumps.length ? jumps : steps;
}

export function advanceCheckers(state: Checkers, move: CheckerMove): Checkers {
  const { from, to, capture } = move;
  const piece = state.pieces[from]!;
  const crowned = !isKing(piece) && (state.turn === 0 ? to < 8 : to >= 56);
  const pieces = state.pieces.slice();
  pieces[from] = null;
  pieces[to] = crowned ? state.turn === 0 ? 'R' : 'B' : piece;
  if (capture !== undefined) pieces[capture] = null;
  const last: [number, number] = [from, to];
  if (capture !== undefined && !crowned) {
    const chaining = { ...state, pieces, last, chain: to, quiet: 0, positions: [] };
    if (checkerMoves(chaining).length) return chaining;
  }
  const irreversible = capture !== undefined || !isKing(piece);
  const turn = other(state.turn);
  const key = positionKey(pieces, turn);
  const positions = irreversible ? [key] : [...state.positions, key];
  const quiet = irreversible ? 0 : state.quiet + 1;
  const next: Checkers = { ...state, pieces, last, turn, chain: null, quiet, positions };
  if (!checkerMoves(next).length) return { ...next, outcome: state.turn };
  if (quiet >= 80 || positions.filter((position) => position === key).length >= 3) return { ...next, outcome: 'draw' };
  return next;
}

export const BOX_EDGES = Array.from({ length: 9 }, (_, box) => {
  const row = Math.floor(box / 3);
  const col = box % 3;
  return [row * 3 + col, (row + 1) * 3 + col, 12 + row * 4 + col, 12 + row * 4 + col + 1];
});

export function advanceDots(state: Dots, index: number): Dots {
  const edges = state.edges.slice();
  edges[index] = state.turn;
  const boxes = state.boxes.slice();
  let scored = false;
  BOX_EDGES.forEach((outline, box) => {
    if (boxes[box] !== null || !outline.includes(index) || !outline.every((edge) => edges[edge] !== null)) return;
    boxes[box] = state.turn;
    scored = true;
  });
  const next = { ...state, edges, boxes, turn: scored ? state.turn : other(state.turn), last: index };
  if (edges.includes(null)) return next;
  return { ...next, outcome: boxes.filter((side) => side === 0).length > boxes.length / 2 ? 0 : 1 };
}

export const RACE_JUMPS: Readonly<Record<number, number>> = {
  4:14, 9:31, 20:38, 28:84, 40:59, 51:67, 63:81, 71:91,
  17:7, 54:34, 62:19, 64:60, 87:24, 93:73, 95:75, 99:78,
};

export function applyClassic(state: ClassicState, input: { type: unknown }, rng: () => number): ClassicState | null {
  if (state.game === 'checkers') {
    if (input.type !== 'checker' || !('from' in input) || !('to' in input)) return null;
    const move = checkerMoves(state).find((move) => move.from === input.from && move.to === input.to);
    return move ? advanceCheckers(state, move) : null;
  }
  if (state.game === 'dots-and-boxes') {
    if (input.type !== 'edge' || !('index' in input) || typeof input.index !== 'number' || !Number.isInteger(input.index) || state.edges[input.index] !== null) return null;
    return advanceDots(state, input.index);
  }
  if (input.type !== 'race-roll') return null;
  const roll = Math.floor(rng() * 6) + 1;
  const squares = [...state.squares];
  const current = squares[state.turn];
  const landed = current + roll > 100 ? current : current + roll;
  const finish = landed !== current ? RACE_JUMPS[landed] ?? landed : current;
  squares[state.turn] = finish;
  return {
    ...state, squares, last: { player: state.turn, roll, landed, finish },
    turn: (state.turn + 1) % squares.length, outcome: finish === 100 ? state.turn : null,
  };
}
