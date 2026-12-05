import { Chess, Move, Square } from 'chess.js';
import {
  advanceTurn, applyMove, Color, createGame, DEFAULT_SETTINGS, GamePlayerInput, GameState, getLegalMoves, rollDie, TokenId,
} from '@leetcode_comrade/ludo-shared';
import { ArenaGame } from './registry';
import { applyClassic, ClassicAction, ClassicGame, ClassicState, startClassic } from './classic';
import { applyPointAction, isPointGame, PointAction, PointGame, PointState, startPoints } from './points';
export type Side = 0 | 1;
type Cell = Side | null;
export type ArenaAction =
  | { type: 'chess'; from: Square; to: Square; promotion?: 'q' | 'r' | 'b' | 'n' }
  | { type: 'cell'; index: number }
  | { type: 'roll' }
  | { type: 'token'; index: TokenId }
  | ClassicAction
  | PointAction;

type GridGame = Exclude<ArenaGame, 'chess' | 'ludo' | ClassicGame | PointGame>;
type GridState = { game: GridGame; cells: Cell[]; turn: Side; outcome: Side | 'draw' | null; last: number | null };
type ChessState = { game: 'chess'; moves: string[] };
type LudoState = { game: 'ludo'; board: GameState; lastRoll: number | null };
export type ArenaState = GridState | ChessState | LudoState | ClassicState | PointState;

const LUDO_COLORS: readonly Color[] = ['red', 'yellow', 'green', 'blue'];
const DIRECTIONS = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]] as const;
const other = (side: Side): Side => side === 0 ? 1 : 0;

export function startArena(game: ArenaGame, seats = 2): ArenaState {
  if (isPointGame(game)) return startPoints(game);
  if (game === 'checkers' || game === 'dots-and-boxes' || game === 'snakes-and-ladders') return startClassic(game, seats);
  if (game === 'chess') return { game, moves: [] };
  if (game === 'ludo') {
    const players: GamePlayerInput[] = LUDO_COLORS.slice(0, seats).map((color, i) => ({
      color, seat: i as GamePlayerInput['seat'], playerId: String(i), name: color, isBot: false, connected: true,
    }));
    return { game, lastRoll: null, board: createGame('station', players, { ...DEFAULT_SETTINGS, turnTimer: 0,
      extraTurnOnSix: true, extraTurnOnCapture: false, extraTurnOnFinish: false, threeSixesForfeit: false,
      needSixToLeaveYard: true, blocking: false, autoMoveSingleLegal: false,
    }) };
  }
  const cells: Cell[] = Array(game === 'reversi' ? 64 : game === 'four-in-a-row' ? 42 : 9).fill(null);
  if (game === 'reversi') {
    cells[27] = cells[36] = 1;
    cells[28] = cells[35] = 0;
  }
  return { game, cells, turn: 0, outcome: null, last: null };
}

export function loadChess(moves: readonly string[]): Chess {
  const engine = new Chess();
  for (const move of moves) engine.move(move);
  return engine;
}

export function chessTargets(engine: Chess, from: Square): Move[] {
  return engine.moves({ square: from, verbose: true });
}

export function arenaTurn(state: ArenaState): number {
  if (state.game === 'ludo') return state.board.activeSeat;
  if (state.game === 'chess') return state.moves.length % 2;
  return state.turn;
}

export function arenaOutcome(state: ArenaState): number | 'draw' | null {
  if (state.game === 'ludo') return state.board.players.find((player) => player.finishedRank === 1)?.seat ?? null;
  if (state.game === 'chess') {
    const engine = loadChess(state.moves);
    if (engine.isCheckmate()) return engine.turn() === 'w' ? 1 : 0;
    return engine.isDraw() ? 'draw' : null;
  }
  return state.outcome;
}

function reversiFlips(cells: readonly Cell[], index: number, side: Side): number[] {
  if (cells[index] !== null) return [];
  return DIRECTIONS.flatMap(([dy, dx]) => {
    const line: number[] = [];
    for (let row = Math.floor(index / 8) + dy, col = index % 8 + dx; row >= 0 && row < 8 && col >= 0 && col < 8; row += dy, col += dx) {
      const next = row * 8 + col;
      if (cells[next] === null) break;
      if (cells[next] === side) return line;
      line.push(next);
    }
    return [];
  });
}

export function gridTargets(state: GridState): number[] {
  if (state.outcome !== null) return [];
  if (state.game === 'four-in-a-row') return Array.from({ length: 7 }, (_, index) => index).filter((index) => state.cells[index] === null);
  return state.cells.flatMap((cell, index) => cell === null && (state.game !== 'reversi' || reversiFlips(state.cells, index, state.turn).length > 0) ? [index] : []);
}

function lineWins(cells: readonly Cell[], index: number, columns: number, length: number, side: Side): boolean {
  const row = Math.floor(index / columns);
  const col = index % columns;
  return [[1, 0], [0, 1], [1, 1], [1, -1]].some(([dy, dx]) => {
    let count = 1;
    for (const direction of [-1, 1]) {
      let nextRow = row + direction * dy;
      let nextCol = col + direction * dx;
      while (nextRow >= 0 && nextRow < cells.length / columns && nextCol >= 0 && nextCol < columns
        && cells[nextRow * columns + nextCol] === side) {
        count++;
        nextRow += direction * dy;
        nextCol += direction * dx;
      }
    }
    return count >= length;
  });
}

export function applyArena(state: ArenaState, action: unknown, rng: () => number = Math.random): ArenaState | null {
  if (!action || typeof action !== 'object' || !('type' in action) || arenaOutcome(state) !== null) return null;
  const input = action as ArenaAction;
  if ('points' in state) return applyPointAction(state, input);
  if (state.game === 'checkers' || state.game === 'dots-and-boxes' || state.game === 'snakes-and-ladders') return applyClassic(state, input, rng);
  if (state.game === 'chess') {
    if (input.type !== 'chess' || typeof input.from !== 'string' || typeof input.to !== 'string') return null;
    try {
      const game = loadChess(state.moves);
      const move = game.move({ from: input.from, to: input.to, promotion: input.promotion });
      return { ...state, moves: [...state.moves, move.san] };
    } catch {
      return null;
    }
  }
  if (state.game === 'ludo') {
    const { board } = state;
    if (input.type === 'roll' && board.phase === 'awaiting_roll') {
      const rolled = rollDie(board, rng);
      const legalMoves = getLegalMoves(rolled);
      const updated = legalMoves.length ? { ...rolled, legalMoves } : advanceTurn(rolled);
      return { ...state, lastRoll: rolled.dice.value, board: { ...updated, log: updated.log.slice(-16) } };
    }
    if (input.type !== 'token' || board.phase !== 'awaiting_move' || !board.legalMoves.some((move) => move.tokenId === input.index)) return null;
    const moved = applyMove(board, input.index);
    const updated = moved.phase === 'animating' ? advanceTurn(moved) : moved;
    return { ...state, board: { ...updated, log: updated.log.slice(-16) } };
  }
  if (input.type !== 'cell' || !gridTargets(state).includes(input.index)) return null;
  const cells = [...state.cells];
  let index = input.index;
  if (state.game === 'four-in-a-row') {
    while (index + 7 < cells.length && cells[index + 7] === null) index += 7;
  }
  const side = state.turn;
  if (state.game === 'reversi') {
    for (const flip of reversiFlips(cells, index, side)) cells[flip] = side;
  }
  cells[index] = side;
  const next: GridState = { ...state, cells, last: index, turn: other(side) };
  if (state.game === 'reversi') {
    if (gridTargets(next).length > 0) return next;
    next.turn = side;
    if (gridTargets(next).length > 0) return next;
    const score = cells.reduce<number>((sum, cell) => sum + (cell === null ? 0 : cell === 0 ? 1 : -1), 0);
    return { ...next, outcome: score === 0 ? 'draw' : score > 0 ? 0 : 1 };
  }
  const isFour = state.game === 'four-in-a-row';
  if (lineWins(cells, index, isFour ? 7 : 3, isFour ? 4 : 3, side)) next.outcome = side;
  else if (!cells.includes(null)) next.outcome = 'draw';
  return next;
}
