import { CSSProperties, useMemo, useState } from 'react';
import { Color, progressToAbsolute, SAFE_SQUARES, START_INDICES, TokenId } from '@leetcode_comrade/ludo-shared';
import { Square } from 'chess.js';
import { ArenaAction, ArenaState, chessTargets, gridTargets, loadChess } from '@engine/arena/games';
import { CheckersBoard, DotsBoard, SnakesBoard } from './ClassicBoards';
import { PointBoard } from './PointBoard';

type Props<S = ArenaState> = { state: S; enabled: boolean; onMove: (action: ArenaAction) => void };
const PIECES = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛', k: '♚' };
const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const PROMOTIONS = ['q', 'r', 'b', 'n'] as const;
const FILES = 'abcdefgh';

function ChessBoard({ state, enabled, onMove, seat }: Props<Extract<ArenaState, { game: 'chess' }>> & { seat: number | null }) {
  const engine = useMemo(() => loadChess(state.moves), [state.moves]);
  const [selected, setSelected] = useState<Square | null>(null);
  const [promotion, setPromotion] = useState<Square | null>(null);
  const targets = selected ? chessTargets(engine, selected) : [];
  const last = engine.history({ verbose: true }).at(-1);
  const play = (to: Square, piece?: (typeof PROMOTIONS)[number]) => {
    if (selected) onMove({ type: 'chess', from: selected, to, promotion: piece });
    setSelected(null);
    setPromotion(null);
  };
  return <>
    <div className="arena-chess" aria-label="Chess board">
      {Array.from({ length: 64 }, (_, index) => {
        const squareIndex = seat === 1 ? 63 - index : index;
        const rank = 8 - Math.floor(squareIndex / 8);
        const file = squareIndex % 8;
        const square = `${FILES[file]}${rank}` as Square;
        const piece = engine.get(square);
        const target = targets.find((move) => move.to === square);
        return <button key={square} type="button"
          aria-label={piece ? `${square}, ${piece.color === 'w' ? 'white' : 'black'} ${PIECE_NAMES[piece.type]}` : square}
          aria-pressed={selected === square}
          data-light={(rank + file) % 2 === 0}
          data-last={last?.from === square || last?.to === square}
          data-target={Boolean(target)}
          data-check={piece?.type === 'k' && piece.color === engine.turn() && engine.isCheck()}
          disabled={!enabled || Boolean(promotion)}
          onClick={() => {
            if (target?.promotion) setPromotion(square);
            else if (target) play(square);
            else setSelected(piece?.color === engine.turn() && selected !== square ? square : null);
          }}>
          {index % 8 === 0 && <small data-rank>{rank}</small>}
          {index >= 56 && <small data-file>{FILES[file]}</small>}
          {piece && <span className="arena-chess-piece" data-color={piece.color} aria-hidden="true">{PIECES[piece.type]}</span>}
        </button>;
      })}
    </div>
    {promotion && <div className="arena-promotion" aria-label="Choose promotion">
      <strong>Promote to</strong>
      {PROMOTIONS.map((piece) => <button key={piece} className="station-button station-button--secondary" type="button" disabled={!enabled} onClick={() => play(promotion, piece)}>{PIECE_NAMES[piece]}</button>)}
      <button className="station-button station-button--secondary" type="button" onClick={() => setPromotion(null)}>Cancel</button>
    </div>}
  </>;
}

function GridBoard({ state, enabled, onMove }: Props<Extract<ArenaState, { cells: unknown }>>) {
  const targets = gridTargets(state);
  const four = state.game === 'four-in-a-row';
  const tic = state.game === 'tic-tac-toe';
  return <div className="arena-grid-board" data-game={state.game} aria-label={four ? 'Four in a Row board' : tic ? 'Tic-Tac-Toe board' : 'Reversi board'}
    style={{ '--columns': four ? 7 : tic ? 3 : 8 } as CSSProperties}>
    {state.cells.map((value, index) => {
      const action = four ? index % 7 : index;
      const move = enabled && targets.includes(action);
      const mark = tic ? value === 0 ? '×' : '○' : '';
      return <button key={index} type="button" disabled={!move}
        tabIndex={four && index >= 7 ? -1 : undefined}
        aria-label={four ? `Drop in column ${action + 1}, row ${Math.floor(index / 7) + 1}` : `Row ${Math.floor(index / (tic ? 3 : 8)) + 1}, column ${index % (tic ? 3 : 8) + 1}${value === null ? ', empty' : tic ? value === 0 ? ', X' : ', O' : value === 0 ? ', black' : ', white'}`}
        data-last={state.last === index} data-target={!four && move}
        onClick={() => onMove({ type: 'cell', index: action })}>
        {value !== null && <span className="arena-counter" data-side={value} aria-hidden="true">{mark}</span>}
      </button>;
    })}
  </div>;
}

type Coord = [number, number];
const seq = (from: number, to: number) => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => from + Math.sign(to - from) * i);
const row = (r: number, from: number, to: number): Coord[] => seq(from, to).map((c) => [r, c]);
const col = (c: number, from: number, to: number): Coord[] => seq(from, to).map((r) => [r, c]);
const TRACK: Coord[] = [
  ...row(6,1,5), ...col(6,5,0), ...row(0,7,8),
  ...col(8,1,5), ...row(6,9,14), ...col(14,7,8),
  ...row(8,13,9), ...col(8,9,14), ...row(14,7,6),
  ...col(6,13,9), ...row(8,5,0), ...col(0,7,6),
];
const HOMES: Record<Color, Coord[]> = {
  red: row(7,1,6), green: col(7,1,6), yellow: row(7,13,8), blue: col(7,13,8),
};
const YARDS: Record<Color, Coord> = { red: [0,0], green: [0,9], yellow: [9,9], blue: [9,0] };
const colorList = Object.keys(YARDS) as Color[];
const cellKey = ([r, c]: Coord) => r * 15 + c;
const paths = new Map(TRACK.map((point, index) => [cellKey(point), index]));
const homes = new Map(colorList.flatMap((color) => HOMES[color].map((point) => [cellKey(point), color] as const)));
const starts = new Map(colorList.map((color) => [START_INDICES[color], color]));
const safe = new Set<number>(SAFE_SQUARES);

function LudoBoard({ state, enabled, onMove }: Props<Extract<ArenaState, { game: 'ludo' }>>) {
  const { board } = state;
  const tokens = new Map<number, { color: Color; index: TokenId; legal: boolean }[]>();
  const active = board.players.find((player) => player.seat === board.activeSeat);
  for (const player of board.players) {
    for (const token of player.tokens) {
      const [r, c] = YARDS[player.color];
      const track = progressToAbsolute(player.color, token.progress);
      const point = token.progress < 0
        ? [r + 1 + Math.floor(token.id / 2) * 3, c + 1 + (token.id % 2) * 3] as Coord
        : track !== null ? TRACK[track] : HOMES[player.color][token.progress - 51];
      if (!point) continue;
      const key = cellKey(point);
      const legal = enabled && player.seat === board.activeSeat && board.legalMoves.some((move) => move.tokenId === token.id);
      tokens.set(key, [...(tokens.get(key) ?? []), { color: player.color, index: token.id, legal }]);
    }
  }
  return <>
    <div className="arena-ludo" aria-label="Ludo board">
      {Array.from({ length: 225 }, (_, i) => {
        const r = Math.floor(i / 15);
        const c = i % 15;
        const path = paths.get(i);
        const yard = colorList.find((color) => {
          const [a, b] = YARDS[color];
          return r >= a && r < a + 6 && c >= b && c < b + 6;
        });
        const start = path === undefined ? undefined : starts.get(path);
        const color = start ?? homes.get(i) ?? yard;
        return <div key={i} className="arena-ludo__cell" data-color={color} data-zone={yard ? 'yard' : path !== undefined ? 'track' : homes.has(i) ? 'home' : 'center'}>
          {path !== undefined && safe.has(path) && <span aria-hidden="true" className="arena-ludo__star">✦</span>}
          {(tokens.get(i) ?? []).map((token) => token.legal
            ? <button type="button" className="arena-ludo__token" key={`${token.color}-${token.index}`} data-color={token.color} data-legal
              aria-label={`Move ${token.color} token ${token.index + 1}`} onClick={() => onMove({ type: 'token', index: token.index })}>{token.index + 1}</button>
            : <span className="arena-ludo__token" key={`${token.color}-${token.index}`} data-color={token.color} aria-hidden="true">{token.index + 1}</span>)}
        </div>;
      })}
    </div>
    <div className="arena-dice">
      <div className="arena-dice__face" aria-label={state.lastRoll ? `Rolled ${state.lastRoll}` : 'No roll yet'}>{state.lastRoll ?? '–'}</div>
      <button className="station-button station-button--primary" type="button"
        disabled={!enabled || board.phase !== 'awaiting_roll'} onClick={() => onMove({ type: 'roll' })}>Roll dice</button>
      {active && board.phase === 'awaiting_move' && <div className="arena-token-controls" aria-label="Tokens">
        {active.tokens.map((token) => <button key={token.id} className="station-button station-button--secondary" type="button"
          disabled={!enabled || !board.legalMoves.some((move) => move.tokenId === token.id)}
          onClick={() => onMove({ type: 'token', index: token.id })}>Token {token.id + 1}</button>)}
      </div>}
    </div>
  </>;
}

export function ArenaBoard({ state, enabled, onMove, seat }: Props & { seat: number | null }) {
  if (state.game === 'chess') return <ChessBoard state={state} enabled={enabled} onMove={onMove} seat={seat} />;
  if (state.game === 'ludo') return <LudoBoard state={state} enabled={enabled} onMove={onMove} />;
  if (state.game === 'checkers') return <CheckersBoard state={state} enabled={enabled} onMove={onMove} seat={seat} />;
  if (state.game === 'dots-and-boxes') return <DotsBoard state={state} enabled={enabled} onMove={onMove} />;
  if (state.game === 'snakes-and-ladders') return <SnakesBoard state={state} enabled={enabled} onMove={onMove} />;
  if ('points' in state) return <PointBoard state={state} enabled={enabled} onMove={onMove} />;
  return <GridBoard state={state} enabled={enabled} onMove={onMove} />;
}
