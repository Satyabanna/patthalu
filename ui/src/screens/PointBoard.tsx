import { useState } from 'react';
import { ArenaAction } from '@engine/arena/games';
import { POINT_BOARDS, PointState, pointMoves } from '@engine/arena/points';

export function PointBoard({ state, enabled, onMove }: {
  state: PointState; enabled: boolean; onMove: (action: ArenaAction) => void;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const moves = enabled ? pointMoves(state) : [];
  const hunt = state.game === 'tigers-and-goats';
  const { coordinates, lines } = POINT_BOARDS[state.game];
  const instruction = state.capture ? 'Choose an opposing counter to remove.' :
    state.reserve[state.turn] ? `Place a ${hunt ? 'goat' : 'counter'} on an open point.` : 'Choose a piece, then a highlighted destination.';
  return <>
    <div className="arena-points" data-hunt={hunt} aria-label={hunt ? 'Tigers and goats board' : 'Navakankari board'}>
      <svg className="arena-points__lines" viewBox="0 0 100 100" aria-hidden="true">
        {lines.map((line) => <polyline key={line.join('-')} points={line.map((point) => coordinates[point].join(',')).join(' ')} />)}
      </svg>
      {coordinates.map(([x, y], index) => {
        const owner = state.points[index];
        const selectable = moves.some((move) => move.from === index);
        const action = moves.find((move) => move.to === index && (move.from ?? null) === selected);
        const name = owner === null ? 'Empty' : hunt ? owner === 0 ? 'Goat' : 'Tiger' : owner === 0 ? 'Mint' : 'Coral';
        return <button key={index} type="button" className="arena-points__point"
          style={{ left: `${x}%`, top: `${y}%` }} data-side={owner ?? undefined} data-target={Boolean(action)}
          data-last={state.last.includes(index)} aria-pressed={selected === index} aria-label={`${name}, point ${index + 1}`}
          disabled={!selectable && !action} onClick={() => {
            if (action) { onMove(action); setSelected(null); }
            else setSelected((before) => before === index ? null : index);
          }}>
          {hunt && owner !== null && <span aria-hidden>{owner === 0 ? 'G' : 'T'}</span>}
        </button>;
      })}
    </div>
    {enabled && <p className="classic-instruction" role="status">{instruction}</p>}
    <div className="arena-scores">
      {hunt ? <><span>Goats to place <strong>{state.reserve[0]}</strong></span><span>Captured <strong>{state.taken}/5</strong></span></>
        : <>{['Mint', 'Coral'].map((label, side) => <span key={label}>{label} <strong>{state.points.filter((piece) => piece === side).length}</strong> on board · <strong>{state.reserve[side]}</strong> to place</span>)}</>}
    </div>
  </>;
}
