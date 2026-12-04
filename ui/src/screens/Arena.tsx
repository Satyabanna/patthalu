import { useMemo, useState } from 'react';
import { applyArena, ArenaAction, ArenaState, arenaOutcome, arenaTurn, loadChess, startArena } from '@engine/arena/games';
import { ArenaGame } from '@engine/arena/registry';
import { ArenaRequest } from '@engine/arena/protocol';
import { useArenaRoom } from '../game/arenaConnection';
import { CATALOG } from '../game/catalog';
import { ArenaBoard } from './ArenaBoard';
import { Rulebook } from './Station';
import './arena.css';

type Request = Extract<ArenaRequest, { type: 'create' | 'join' }>;

function playerNames(game: ArenaGame, seats: number): string[] {
  switch (game) {
    case 'chess': return ['White', 'Black'];
    case 'ludo': return ['Red', 'Yellow', 'Green', 'Blue'].slice(0, seats);
    case 'tic-tac-toe': return ['X', 'O'];
    case 'reversi': return ['Black', 'White'];
    case 'four-in-a-row': return ['Mint', 'Coral'];
  }
}

function MatchBoard({ state, enabled, onMove, seat }: { state: ArenaState; enabled: boolean; onMove: (action: ArenaAction) => void; seat: number | null }) {
  const outcome = useMemo(() => arenaOutcome(state), [state]);
  const names = playerNames(state.game, state.game === 'ludo' ? state.board.players.length : 2);
  const turn = arenaTurn(state);
  const check = useMemo(() => state.game === 'chess' && loadChess(state.moves).isCheck(), [state]);
  const status = outcome === 'draw' ? 'Draw' : outcome !== null ? `${names[outcome]} wins` :
    seat === turn ? `Your turn · ${names[turn]}` : `${names[turn]} to play`;
  return <>
    <div className="arena-turn" role="status"><strong>{status}</strong>{check && outcome === null && <span>Check</span>}</div>
    <ArenaBoard state={state} enabled={enabled && outcome === null} onMove={onMove} seat={seat} />
    {state.game === 'reversi' && <div className="arena-scores">{names.map((name, index) => (
      <span key={name}>{name} <strong>{state.cells.filter((cell) => cell === index).length}</strong></span>
    ))}</div>}
  </>;
}

export function Arena({ game }: { game: ArenaGame }) {
  const listing = CATALOG.find((entry) => entry.id === game)!;
  const route = `/play/${game}`;
  const [request, setRequest] = useState<Request | null>(() => {
    const code = new URLSearchParams(location.search).get('match');
    return code ? { type: 'join', code, game } : null;
  });
  const [local, setLocal] = useState<ArenaState | null>(null);
  const [localRound, setLocalRound] = useState(0);
  const [seats, setSeats] = useState(2);
  const [codeInput, setCodeInput] = useState('');
  const [rules, setRules] = useState(false);
  const [shareFeedback, setShareFeedback] = useState('');
  const room = useArenaRoom(game, request);
  const online = room.snapshot;
  const state = local ?? online?.state ?? null;
  const seat = local ? null : room.seat;
  const mode = local ? 'Local multiplayer' : request ? 'Online room' : null;
  const labels = playerNames(game, online?.seats ?? seats);
  const outcome = useMemo(() => state && arenaOutcome(state), [state]);
  const enabled = Boolean(local || (online && room.status === 'connected' && state && arenaTurn(state) === seat
    && online.connected.filter(Boolean).length === online.seats));
  const invite = online ? `${location.origin}${route}?match=${online.code}` : '';
  const joined = online?.connected.length ?? 0;
  const disconnected = Boolean(online && online.connected.some((connected) => !connected));

  function move(action: ArenaAction) {
    if (!enabled) return;
    if (local) setLocal((current) => current && (applyArena(current, action) ?? current));
    else if (online) room.send({ type: 'move', revision: online.revision, action });
  }

  function resetLocal() {
    setLocal(startArena(game, seats));
    setLocalRound((round) => round + 1);
  }

  return <div className="station arena">
    <header className="arena-bar">
      <a href="/" className="station-wordmark" aria-label="gameZ.station home"><span className="station-mark" aria-hidden="true">Z</span><span>gameZ<span className="station-wordmark__accent">.station</span></span></a>
      <button className="station-button station-button--secondary" type="button" onClick={() => setRules(true)}>Rulebook</button>
    </header>
    <main className="arena-main">
      <header className="arena-heading">
        <div>
          <h1>{listing.name}</h1>
          <p>{mode ?? listing.description}</p>
        </div>
        {mode && <a className="station-button station-button--secondary" href={route}>Game menu</a>}
      </header>
      {!mode ? (
        <section className="arena-start" aria-label="Match options">
          {game === 'ludo' && <label className="arena-field">Players <select aria-label="Number of players" value={seats} onChange={(event) => setSeats(Number(event.target.value))}>
            <option value="2">2 players</option><option value="3">3 players</option><option value="4">4 players</option>
          </select></label>}
          <div className="arena-start__buttons">
            <button className="station-button station-button--primary" type="button" onClick={resetLocal}>Play on this device</button>
            <button className="station-button station-button--secondary" type="button" onClick={() => setRequest({ type: 'create', game, seats })}>Create online room</button>
          </div>
          <form className="arena-join" onSubmit={(event) => {
            event.preventDefault();
            if (/^[a-f0-9]{8}$/i.test(codeInput.trim())) setRequest({ type: 'join', game, code: codeInput.trim() });
          }}>
            <label className="arena-field">Room code <input value={codeInput} onChange={(event) => setCodeInput(event.target.value)} maxLength={8} placeholder="8-character code" autoCapitalize="off" spellCheck={false} /></label>
            <button className="station-button station-button--secondary" type="submit" disabled={!/^[a-f0-9]{8}$/i.test(codeInput.trim())}>Join room</button>
          </form>
        </section>
      ) : (
        <div className="arena-match">
          <section className="arena-surface" aria-label="Game">
            {state ? <MatchBoard key={local ? localRound : online?.state === state && state.game === 'chess' && state.moves.length === 0 ? 'fresh-chess' : 'match'} state={state} enabled={enabled} onMove={move} seat={seat} />
              : <div className="arena-wait" role="status"><h2>{room.status === 'closed' ? 'Room unavailable' : online ? 'Waiting for players' : 'Connecting…'}</h2>
                {online && <p>{joined} of {online.seats} seats filled</p>}</div>}
          </section>
          <aside className="arena-sidebar" aria-label="Match information">
            <section className="arena-panel">
              <h2>Players</h2>
              <ul className="arena-players">
                {labels.map((label, index) => <li key={label} data-active={state && outcome === null && arenaTurn(state) === index}>
                  <span className="arena-player-dot" data-game={game} data-side={index} /><strong>{label}</strong>
                  {seat === index && <span>You</span>}
                  {online && seat !== index && <span>{online.connected[index] ? 'Connected' : index < joined ? 'Away' : 'Open'}</span>}
                </li>)}
              </ul>
            </section>
            {online && <section className="arena-panel">
              <h2>Invite friends</h2>
              <p>Room code <strong className="arena-code">{online.code}</strong></p>
              <button className="station-button station-button--secondary" type="button" onClick={async () => {
                try {
                  if (typeof navigator.share === 'function') await navigator.share({ title: listing.name, url: invite });
                  else {
                    await navigator.clipboard.writeText(invite);
                    setShareFeedback('Invite copied.');
                  }
                } catch (error) {
                  if (!(error instanceof DOMException && error.name === 'AbortError')) setShareFeedback('Select the address below to copy it.');
                }
              }}>Share invite</button>
              <input className="arena-invite" aria-label="Invite link" readOnly value={invite} onFocus={(event) => event.target.select()} />
              {shareFeedback && <p role="status">{shareFeedback}</p>}
            </section>}
            {room.error && <p className="arena-feedback" role="alert">{room.error}</p>}
            {room.status === 'reconnecting' && <p className="arena-feedback" role="status">Reconnecting to your seat…</p>}
            {disconnected && room.status === 'connected' && <p className="arena-feedback" role="status">Match paused while a player is away.</p>}
            {local && <button className="station-button station-button--secondary" type="button" onClick={resetLocal}>{outcome === null ? 'Restart match' : 'Play again'}</button>}
            {online && outcome !== null && state && <button className="station-button station-button--primary" type="button"
              disabled={room.status !== 'connected' || online.rematch.includes(seat ?? -1)}
              onClick={() => room.send({ type: 'rematch', revision: online.revision })}>
              {online.rematch.includes(seat ?? -1) ? 'Waiting for rematch' : 'Request rematch'}
            </button>}
          </aside>
        </div>
      )}
      {(game === 'chess' || game === 'ludo') && <footer className="arena-credits">
        Rules engine <a href={game === 'chess' ? 'https://github.com/jhlywa/chess.js' : 'https://github.com/Jarjis-Alam/Chakra'} target="_blank" rel="noreferrer">{game === 'chess' ? 'chess.js' : 'Chakra'}</a>
        <a href={game === 'chess' ? '/licenses/chess-js.txt' : '/licenses/ludo-shared.txt'} target="_blank" rel="noreferrer">License</a>
      </footer>}
    </main>
    {rules && <Rulebook game={listing} onClose={() => setRules(false)} showPlay={false} />}
  </div>;
}
