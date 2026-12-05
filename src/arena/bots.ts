import { Chess, Color, Move } from 'chess.js';
import { applyMove, isSafeSquare, normalBot, progressToAbsolute } from '@leetcode_comrade/ludo-shared';
import { applyArena, ArenaAction, ArenaState, arenaOutcome, gridTargets, loadChess, Side } from './games';
import { advanceCheckers, advanceDots, BOX_EDGES, Checkers, checkerMoves, Dots, isKing, sideOf } from './classic';
import { advancePoints, MILLS, POINT_BOARDS, pointMoves, PointState } from './points';

export type Difficulty = 'standard' | 'challenge';
export interface BotChoice { action: ArenaAction; detail: string }
type Grid = Extract<ArenaState, { cells: unknown }>;
type Ludo = Extract<ArenaState, { game: 'ludo' }>;
const WIN = 100_000;

const FOUR_LINES = Array.from({ length: 42 }, (_, index) => {
  const row = Math.floor(index / 7);
  const col = index % 7;
  return [[0, 1], [1, 0], [1, 1], [1, -1]].flatMap(([dy, dx]) => {
    const y = row + 3 * dy;
    const x = col + 3 * dx;
    return y >= 0 && y < 6 && x >= 0 && x < 7
      ? [Array.from({ length: 4 }, (_, i) => (row + i * dy) * 7 + col + i * dx)] : [];
  });
}).flat();
const CORNERS = [0, 7, 56, 63];
const CORNER_NEIGHBORS = [[1, 8, 9], [6, 14, 15], [48, 49, 57], [54, 55, 62]];

function gridValue(state: Grid, root: Side): number {
  const sign = (cell: Side | null) => cell === null ? 0 : cell === root ? 1 : -1;
  if (state.game === 'tic-tac-toe') {
    return state.cells.reduce<number>((value, cell, index) => value + sign(cell) * (index === 4 ? 4 : index % 2 === 0 ? 2 : 1), 0);
  }
  if (state.game === 'four-in-a-row') {
    const threats = FOUR_LINES.reduce((value, line) => {
      const pieces = line.map((index) => sign(state.cells[index]));
      if (pieces.includes(1) && pieces.includes(-1)) return value;
      const total = pieces.reduce<number>((count, piece) => count + piece, 0);
      return value + total * Math.abs(total) * Math.abs(total);
    }, 0);
    return threats + state.cells.reduce<number>((value, cell, index) => value + (index % 7 === 3 ? 4 * sign(cell) : 0), 0);
  }
  const discs = state.cells.reduce<number>((value, cell) => value + sign(cell), 0);
  const cornerValue = CORNERS.reduce((value, index, corner) => value + (state.cells[index] === null
    ? -12 * CORNER_NEIGHBORS[corner].reduce((sum, neighbor) => sum + sign(state.cells[neighbor]), 0)
    : 42 * sign(state.cells[index])), 0);
  const mobility = gridTargets({ ...state, turn: root }).length - gridTargets({ ...state, turn: root === 0 ? 1 : 0 }).length;
  return cornerValue + mobility * 5 + discs * (state.cells.filter((cell) => cell === null).length <= 12 ? 4 : 1);
}

function gridMoves(state: Grid) {
  const moves = gridTargets(state);
  if (state.game === 'four-in-a-row') return moves.sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3));
  if (state.game === 'tic-tac-toe') return [4, 0, 2, 6, 8, 1, 3, 5, 7].filter((index) => moves.includes(index));
  return moves.sort((a, b) => Number(CORNERS.includes(b)) - Number(CORNERS.includes(a)));
}

function gridSearch(state: Grid, root: Side, depth: number, alpha: number, beta: number): number {
  if (state.outcome !== null) return state.outcome === 'draw' ? 0 : state.outcome === root ? WIN + depth : -WIN - depth;
  if (!depth) return gridValue(state, root);
  const maximize = state.turn === root;
  let value = maximize ? -Infinity : Infinity;
  for (const index of gridMoves(state)) {
    const next = applyArena(state, { type: 'cell', index }) as Grid;
    const score = gridSearch(next, root, depth - 1, alpha, beta);
    if (maximize) {
      value = Math.max(value, score);
      alpha = Math.max(alpha, value);
    } else {
      value = Math.min(value, score);
      beta = Math.min(beta, value);
    }
    if (alpha >= beta) break;
  }
  return value;
}

function chooseGrid(state: Grid, difficulty: Difficulty): BotChoice | null {
  const challenge = difficulty === 'challenge';
  const depth = state.game === 'tic-tac-toe' ? challenge ? 9 : 2 :
    state.game === 'four-in-a-row' ? challenge ? 5 : 3 : challenge ? 4 : 2;
  let result: BotChoice | null = null;
  let best = -Infinity;
  for (const index of gridMoves(state)) {
    const action = { type: 'cell', index } as const;
    const next = applyArena(state, action) as Grid;
    const score = gridSearch(next, state.turn, depth - 1, best, Infinity);
    if (score <= best) continue;
    best = score;
    const detail = next.outcome === state.turn ? 'Took a winning move.' :
      state.game === 'four-in-a-row' ? `Dropped in column ${index + 1} after checking lines and replies.` :
      state.game === 'reversi' ? CORNERS.includes(index) ? 'Secured a corner disc.' : 'Compared corner access and the moves left open to both sides.' :
        'Checked for a win, a block, and future lines.';
    result = { action, detail };
  }
  return result;
}

const PIECE_VALUE = { p: 100, n: 320, b: 335, r: 500, q: 930, k: 0 };
const captureValue = (move: Move) => (move.captured ? PIECE_VALUE[move.captured] * 10 - PIECE_VALUE[move.piece] : 0)
  + (move.promotion ? PIECE_VALUE[move.promotion] : 0);
const order = (moves: Move[]) => moves.sort((a, b) => captureValue(b) - captureValue(a));
function chessValue(engine: Chess, side: Color): number {
  let value = 0;
  for (const [row, rank] of engine.board().entries()) {
    for (const [file, piece] of rank.entries()) {
      if (!piece) continue;
      const own = piece.color === side ? 1 : -1;
      const advance = piece.color === 'w' ? 6 - row : row - 1;
      const center = 7 - Math.abs(row - 3.5) - Math.abs(file - 3.5);
      let position = 0;
      if (piece.type === 'p') position = advance * 7 + center * 3;
      if (piece.type === 'n' || piece.type === 'b') position = center * 9;
      if (piece.type === 'k' && advance === -1 && (file === 2 || file === 6)) position = 28;
      value += own * (PIECE_VALUE[piece.type] + position);
    }
  }
  return value;
}

const SEARCH_LIMIT = Symbol('chess search limit');

function chooseChess(state: Extract<ArenaState, { game: 'chess' }>, difficulty: Difficulty): BotChoice | null {
  const engine = loadChess(state.moves);
  const side = engine.turn();
  let candidates = order(engine.moves({ verbose: true }));
  if (!candidates.length) return null;
  let remaining = difficulty === 'challenge' ? 1600 : 420;
  const maxDepth = difficulty === 'challenge' ? 3 : 2;
  function search(depth: number, alpha: number, beta: number): number {
    if (--remaining < 0) throw SEARCH_LIMIT;
    const maximize = engine.turn() === side;
    const checked = engine.isCheck();
    if (depth === 0 && !checked) return chessValue(engine, side);
    const moves = order(engine.moves({ verbose: true }));
    if (moves.length === 0) return checked ? (maximize ? -WIN - depth : WIN + depth) : 0;
    if (engine.isInsufficientMaterial() || engine.isThreefoldRepetition() || engine.isDrawByFiftyMoves()) return 0;
    if (!depth) return chessValue(engine, side);
    let score = maximize ? -Infinity : Infinity;
    for (const move of moves) {
      engine.move(move);
      let result: number;
      try { result = search(depth - 1, alpha, beta); } finally { engine.undo(); }
      if (maximize) { score = Math.max(score, result); alpha = Math.max(score, alpha); }
      else { score = Math.min(score, result); beta = Math.min(score, beta); }
      if (alpha >= beta) break;
    }
    return score;
  }
  let best = candidates[0];
  for (let depth = 1; depth <= maxDepth; depth++) {
    try {
      let high = -Infinity;
      let pick = candidates[0];
      for (const move of candidates) {
        engine.move(move);
        let score: number;
        try { score = search(depth - 1, high, Infinity); } finally { engine.undo(); }
        if (score > high) { high = score; pick = move; }
      }
      best = pick;
      candidates = [best, ...candidates.filter((move) => move !== best)];
      if (high >= WIN) break;
    } catch (error) {
      if (error !== SEARCH_LIMIT) throw error;
      break;
    }
  }
  const detail = best.san.endsWith('#') ? `${best.san} gives checkmate.` :
    best.captured ? `${best.san} captures a piece after considering replies.` :
      `${best.san} was preferred after comparing material and position.`;
  return { action: { type: 'chess', from: best.from, to: best.to, promotion: best.promotion as 'q' | 'r' | 'b' | 'n' | undefined }, detail };
}

function chooseLudo(state: Ludo, difficulty: Difficulty, rng: () => number): BotChoice | null {
  const { board } = state;
  if (board.phase === 'awaiting_roll') return { action: { type: 'roll' }, detail: 'Rolled the same fair die used by every player.' };
  if (board.phase !== 'awaiting_move' || !board.legalMoves.length) return null;
  if (difficulty === 'standard') {
    const result = normalBot(board, rng);
    const entry = result.log.slice(board.log.length).find((event) => event.type === 'moved');
    if (entry) {
      return { action: { type: 'token', index: (entry.data as { tokenId: 0 | 1 | 2 | 3 }).tokenId },
        detail: 'Compared captures, safe squares, and progress toward home.' };
    }
  }
  const player = board.players.find((entry) => entry.seat === board.activeSeat)!;
  let best: BotChoice | null = null;
  let high = -Infinity;
  for (const move of board.legalMoves) {
    const next = applyMove(board, move.tokenId);
    const captures = next.log.slice(board.log.length).filter((entry) => entry.type === 'captured').length;
    const landing = progressToAbsolute(player.color, move.to);
    const safe = landing === null || isSafeSquare(landing);
    const token = player.tokens.find((entry) => entry.id === move.tokenId)!;
    let threats = 0;
    if (landing !== null && !safe) {
      for (const enemy of next.players) {
        if (enemy.seat === player.seat) continue;
        for (const pawn of enemy.tokens) {
          const square = progressToAbsolute(enemy.color, pawn.progress);
          if (square === null) continue;
          const distance = (landing - square + 52) % 52;
          if (distance > 0 && distance <= 6 && progressToAbsolute(enemy.color, pawn.progress + distance) === landing) threats++;
        }
      }
    }
    const score = (move.to === 56 ? 60 : 0) + captures * 55 + (safe ? 17 : 0) - threats * 15
      + (token.progress < 0 ? 13 : (move.to - token.progress) * 2 + token.progress / 6);
    if (score <= high) continue;
    high = score;
    best = { action: { type: 'token', index: move.tokenId }, detail: captures ? 'Captured an opposing token.' :
      move.to === 56 ? 'Brought a token home.' : safe ? 'Moved a token to a protected square or its home lane.' : 'Compared progress with the risk of being captured.' };
  }
  return best;
}


function classicOptions(state: Checkers | Dots): { action: ArenaAction; next: Checkers | Dots; priority: number }[] {
  if (state.game === 'checkers') {
    return checkerMoves(state).map((move) => ({
      action: { type: 'checker' as const, from: move.from, to: move.to },
      next: advanceCheckers(state, move),
      priority: (move.capture !== undefined ? 10 : 0) + (move.to % 8 > 1 && move.to % 8 < 6 ? 1 : 0),
    })).sort((a, b) => b.priority - a.priority);
  }
  return state.edges.flatMap((owner, index) => {
    if (owner !== null) return [];
    const next = advanceDots(state, index);
    const scored = next.boxes.filter((side, i) => side !== state.boxes[i]).length;
    const openings = BOX_EDGES.filter((edges) => edges.includes(index) && edges.filter((edge) => next.edges[edge] !== null).length === 3).length;
    return [{ action: { type: 'edge' as const, index }, next, priority: scored * 10 - openings }];
  }).sort((a, b) => b.priority - a.priority);
}

function classicValue(state: Checkers | Dots, side: Side): number {
  if (state.game === 'dots-and-boxes') {
    return state.boxes.reduce<number>((score, owner) => score + (owner === null ? 0 : owner === side ? 100 : -100), 0);
  }
  return state.pieces.reduce<number>((score, piece, i) => {
    if (!piece) return score;
    const owner = sideOf(piece);
    const advance = owner === 0 ? 7 - Math.floor(i / 8) : Math.floor(i / 8);
    const center = 7 - Math.abs(Math.floor(i / 8) - 3.5) - Math.abs(i % 8 - 3.5);
    return score + (owner === side ? 1 : -1) * ((isKing(piece) ? 175 : 100 + advance * 4) + center * 3);
  }, 0);
}

function classicSearch(state: Checkers | Dots, side: Side, depth: number, alpha: number, beta: number): number {
  if (state.outcome !== null) return state.outcome === 'draw' ? 0 : state.outcome === side ? WIN + depth : -WIN - depth;
  if (depth === 0) return classicValue(state, side);
  const maximize = state.turn === side;
  let score = maximize ? -Infinity : Infinity;
  for (const { next } of classicOptions(state)) {
    const value = classicSearch(next, side, depth - 1, alpha, beta);
    if (maximize) { score = Math.max(score, value); alpha = Math.max(alpha, score); }
    else { score = Math.min(score, value); beta = Math.min(beta, score); }
    if (alpha >= beta) break;
  }
  return score;
}

function chooseClassic(state: Checkers | Dots, difficulty: Difficulty): BotChoice | null {
  const depth = state.game === 'checkers' ? difficulty === 'challenge' ? 4 : 2 : difficulty === 'challenge' ? 3 : 2;
  let choice: BotChoice | null = null;
  let best = -Infinity;
  for (const { action, next, priority } of classicOptions(state)) {
    const score = classicSearch(next, state.turn, depth - 1, best - priority / 10, Infinity) + priority / 10;
    if (score <= best) continue;
    best = score;
    choice = { action, detail: state.game === 'checkers'
      ? priority >= 10 ? 'Took a required capture and considered the resulting position.' : 'Compared replies, piece safety, and progress toward crowning.'
      : priority >= 10 ? 'Closed a box and kept the turn.' : 'Compared edges by the boxes they leave open.' };
  }
  return choice;
}


function pointValue(state: PointState, side: Side): number {
  if (state.outcome !== null) return state.outcome === 'draw' ? 0 : state.outcome === side ? WIN : -WIN;
  if (state.game === 'tigers-and-goats') {
    const tigers = pointMoves({ ...state, turn: 1 });
    const captures = tigers.filter(({ from, to }) => from !== undefined
      && !POINT_BOARDS['tigers-and-goats'].neighbors[from].includes(to)).length;
    const mobile = new Set(tigers.map(({ from }) => from)).size;
    return (side === 1 ? 1 : -1) * (state.taken * 96 + captures * 54 + mobile * 16 + tigers.length * 4);
  }
  const values = [0, 1].map((player) => {
    const material = state.points.filter((piece) => piece === player).length + state.reserve[player];
    const lines = MILLS.reduce((total, mill) => {
      const pieces = mill.map((i) => state.points[i]);
      if (pieces.includes(player === 0 ? 1 : 0)) return total;
      const own = pieces.filter((piece) => piece === player).length;
      return total + (own === 3 ? 22 : own === 2 ? 15 : own === 1 ? 2 : 0);
    }, 0);
    return material * 100 + lines + (state.turn === player && state.capture ? 75 : 0);
  });
  return values[side] - values[side === 0 ? 1 : 0];
}

function choosePoints(state: PointState, difficulty: Difficulty): BotChoice | null {
  const root = state.turn;
  const depth = difficulty === 'challenge' ? 3 : 2;
  function options(position: PointState) {
    return pointMoves(position).map((action) => {
      const next = advancePoints(position, action);
      return { action, next, order: pointValue(next, position.turn) };
    }).sort((a, b) => b.order - a.order);
  }
  function search(position: PointState, remaining: number, alpha: number, beta: number): number {
    if (remaining === 0 || position.outcome !== null) return pointValue(position, root);
    const maximize = position.turn === root;
    let score = maximize ? -Infinity : Infinity;
    for (const { next } of options(position).slice(0, 8)) {
      const value = search(next, remaining - 1, alpha, beta);
      if (maximize) { score = Math.max(score, value); alpha = Math.max(alpha, score); }
      else { score = Math.min(score, value); beta = Math.min(beta, score); }
      if (alpha >= beta) break;
    }
    return score;
  }
  let score = -Infinity;
  let best: BotChoice | null = null;
  for (const { action, next } of options(state)) {
    const value = search(next, depth - 1, score, Infinity);
    if (value <= score) continue;
    score = value;
    const detail = state.game === 'navakankari'
      ? next.capture ? 'Formed a row of three and earned a capture.' : state.capture ? 'Removed an eligible counter to disrupt the opposing position.' : 'Compared open rows and threats on the next turn.'
      : next.taken > state.taken ? 'Jumped a goat along a board line.' : state.turn === 0 ? 'Looked for ways to block tigers and avoid jumps.' : 'Kept escape and capture routes open.';
    best = { action, detail };
  }
  return best;
}

export function chooseArenaMove(state: ArenaState, difficulty: Difficulty, rng = Math.random): BotChoice | null {
  if (arenaOutcome(state) !== null) return null;
  if (state.game === 'chess') return chooseChess(state, difficulty);
  if (state.game === 'ludo') return chooseLudo(state, difficulty, rng);
  if (state.game === 'checkers' || state.game === 'dots-and-boxes') return chooseClassic(state, difficulty);
  if (state.game === 'snakes-and-ladders') return { action: { type: 'race-roll' }, detail: 'Rolled the same die as every player. There is no move to choose.' };
  if ('points' in state) return choosePoints(state, difficulty);
  return chooseGrid(state, difficulty);
}
