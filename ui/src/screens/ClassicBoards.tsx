import { useState } from 'react';
import { Checkers, checkerMoves, Dots, isKing, RACE_JUMPS, sideOf, Snakes } from '@engine/arena/classic';
import { ArenaAction } from '@engine/arena/games';

type BoardProps<State> = { state: State; enabled: boolean; onMove: (action: ArenaAction) => void };

export const RACE_LABELS = ['Red', 'Gold', 'Mint', 'Blue'];

export function CheckersBoard({ state, enabled, onMove, seat }: BoardProps<Checkers> & { seat: number | null }) {
  const [selection, setSelection] = useState<number | null>(null);
  const moves = enabled ? checkerMoves(state) : [];
  const picked = state.chain ?? selection;
  const hasCapture = moves.some((move) => move.capture !== undefined);
  return <>
    <div className="arena-chess arena-checkers" aria-label="Checkers board">
      {Array.from({ length: 64 }, (_, visual) => {
        const square = seat === 1 ? 63 - visual : visual;
        const row = Math.floor(square / 8);
        const col = square % 8;
        const piece = state.pieces[square];
        const target = moves.find((move) => move.from === picked && move.to === square);
        const selectable = moves.some((move) => move.from === square);
        const label = `${'abcdefgh'[col]}${8 - row}`;
        return <button key={square} type="button" aria-label={piece ? `${label}, ${sideOf(piece) === 0 ? 'red' : 'black'} ${isKing(piece) ? 'king' : 'checker'}` : label}
          aria-pressed={picked === square} data-light={(row + col) % 2 === 0} data-target={Boolean(target)}
          data-last={state.last?.includes(square)} disabled={!target && !selectable}
          onClick={() => {
            if (target) {
              onMove({ type: 'checker', from: target.from, to: target.to });
              setSelection(null);
            } else setSelection(picked === square ? null : square);
          }}>
          {piece && <span className="arena-checker" data-side={sideOf(piece)} aria-hidden>{isKing(piece) ? '♛' : ''}</span>}
        </button>;
      })}
    </div>
    {enabled && hasCapture && <p className="classic-instruction" role="status">{state.chain === null ? 'A capture is required.' : 'Keep jumping with the same checker.'}</p>}
  </>;
}

export function DotsBoard({ state, enabled, onMove }: BoardProps<Dots>) {
  return <>
    <div className="arena-dots" aria-label="Dots and Boxes board">
      {Array.from({ length: 49 }, (_, index) => {
        const row = Math.floor(index / 7);
        const col = index % 7;
        if (row % 2 === 0 && col % 2 === 0) return <span key={index} className="arena-dots__point" aria-hidden />;
        if (row % 2 === 1 && col % 2 === 1) {
          const owner = state.boxes[Math.floor(row / 2) * 3 + Math.floor(col / 2)];
          return <span key={index} className="arena-dots__box" data-side={owner ?? undefined} aria-hidden>{owner === 0 ? 'M' : owner === 1 ? 'C' : ''}</span>;
        }
        const horizontal = row % 2 === 0;
        const edge = horizontal ? (row / 2) * 3 + Math.floor(col / 2) : 12 + Math.floor(row / 2) * 4 + col / 2;
        const owner = state.edges[edge];
        return <button key={index} className="arena-dots__edge" data-axis={horizontal ? 'horizontal' : 'vertical'}
          data-side={owner ?? undefined} data-last={state.last === edge} type="button"
          aria-label={`${horizontal ? 'Horizontal' : 'Vertical'} edge, row ${Math.floor(row / 2) + 1}, column ${Math.floor(col / 2) + 1}`}
          disabled={!enabled || owner !== null} onClick={() => onMove({ type: 'edge', index: edge })}><span /></button>;
      })}
    </div>
    <div className="arena-scores">
      <span>Mint <strong>{state.boxes.filter((side) => side === 0).length}</strong></span>
      <span>Coral <strong>{state.boxes.filter((side) => side === 1).length}</strong></span>
    </div>
  </>;
}

function squareAt(index: number): number {
  const rowFromBottom = 9 - Math.floor(index / 10);
  const col = index % 10;
  return rowFromBottom * 10 + (rowFromBottom % 2 === 0 ? col + 1 : 10 - col);
}
function pointAt(square: number): [number, number] {
  const row = Math.floor((square - 1) / 10);
  const col = (square - 1) % 10;
  return [50 + (row % 2 === 0 ? col : 9 - col) * 100, 950 - row * 100];
}

export function SnakesBoard({ state, enabled, onMove }: BoardProps<Snakes>) {
  const last = state.last;
  return <>
    <div className="arena-race" aria-label="Snakes and Ladders board">
      <div className="arena-race__tiles">
        {Array.from({ length: 100 }, (_, index) => {
          const square = squareAt(index);
          const marked = square === last?.finish;
          return <div key={square} data-alt={(Math.floor(index / 10) + index % 10) % 2 === 1} data-last={marked}>
            <small>{square}</small>
          </div>;
        })}
      </div>
      <svg className="arena-race__paths" viewBox="0 0 1000 1000" aria-hidden="true">
        {Object.entries(RACE_JUMPS).map(([from, to]) => {
          const start = Number(from);
          const [x1, y1] = pointAt(start);
          const [x2, y2] = pointAt(to);
          const length = Math.hypot(x2 - x1, y2 - y1);
          const dx = (y2 - y1) / length * 12;
          const dy = (x1 - x2) / length * 12;
          if (to < start) {
            const path = `M ${x1} ${y1} C ${x1 + 7 * dx} ${y1 + 7 * dy}, ${x2 - 7 * dx} ${y2 - 7 * dy}, ${x2} ${y2}`;
            return <g key={from} className="arena-race__snake"><path d={path} /><circle cx={x1} cy={y1} r="11" /></g>;
          }
          const rungs = Math.max(3, Math.floor(length / 35));
          return <g key={from} className="arena-race__ladder">
            {[-1, 1].map((sign) => <line key={sign} x1={x1 + sign * dx} y1={y1 + sign * dy} x2={x2 + sign * dx} y2={y2 + sign * dy} />)}
            {Array.from({ length: rungs }, (_, i) => {
              const ratio = (i + 1) / (rungs + 1);
              const x = x1 + (x2 - x1) * ratio;
              const y = y1 + (y2 - y1) * ratio;
              return <line key={i} x1={x - dx} y1={y - dy} x2={x + dx} y2={y + dy} />;
            })}
          </g>;
        })}
      </svg>
      <div className="arena-race__positions">
        {state.squares.map((square, side) => {
          if (!square) return null;
          const [x, y] = pointAt(square);
          const shared = state.squares.filter((s, index) => s === square && index < side).length;
          return <span key={side} className="arena-race-token" data-side={side} title={`${RACE_LABELS[side]} on ${square}`}
            style={{ left: `${x / 10 + (shared % 2) * 3 - 1.5}%`, top: `${y / 10 + Math.floor(shared / 2) * 3}%` }}>{side + 1}</span>;
        })}
      </div>
    </div>
    <div className="arena-dice">
      <div className="arena-dice__face" aria-label={last ? `Rolled ${last.roll}` : 'No roll yet'}>{last?.roll ?? '–'}</div>
      <button className="station-button station-button--primary" type="button" disabled={!enabled} onClick={() => onMove({ type: 'race-roll' })}>Roll dice</button>
    </div>
    {last && <p className="classic-instruction" role="status">
      {RACE_LABELS[last.player]} rolled {last.roll}. {last.finish > last.landed ? `Climbed a ladder to ${last.finish}.`
        : last.finish < last.landed ? `Slid down a snake to ${last.finish}.` : `On square ${last.finish}.`}
    </p>}
  </>;
}
