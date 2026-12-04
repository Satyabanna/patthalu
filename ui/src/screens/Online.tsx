import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import { Avatar, GameButton, Icon } from '../components/bits';
import { ChatDock } from '../components/Chat';
import { useOnline, useOnlineTable } from '../game/online';
import { ClientMessage, RoomInfo, RoomSettings, TURN_SECONDS_CHOICES } from '../game/protocol';
import { VARIANT_INFO, VariantId } from '../game/session';
import { Table } from './Table';

const ORDER: VariantId[] = ['least-count', 'rummy-13', 'teen-patti', 'holdem'];
const NAME_KEY = 'patthalu:name';

/** Name, then host a new table or join one by code. */
export function OnlineEntry({
  variant,
  ai,
  code: initialCode,
  onBack,
  onGo,
}: {
  variant: VariantId;
  ai: number;
  code?: string;
  onBack: () => void;
  onGo: (first: ClientMessage) => void;
}) {
  const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? '');
  const [code, setCode] = useState(initialCode ?? '');
  const clean = name.trim();
  const go = (first: ClientMessage) => {
    localStorage.setItem(NAME_KEY, clean);
    onGo(first);
  };
  return (
    <div className="lobby online">
      <header className="online__head">
        <button type="button" className="round-btn" onClick={onBack} aria-label="Back to games">
          <Icon.exit />
        </button>
        <h1 className="online__title">Play with friends</h1>
      </header>

      <label className="field field--name">
        <span>Your name</span>
        <input value={name} maxLength={16} autoComplete="nickname" placeholder="e.g. Satya" onChange={(e) => setName(e.target.value)} />
      </label>

      <div className="online__cards">
        {!initialCode && (
          <motion.section className="panel" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
            <h2>Host a table</h2>
            <p>
              {VARIANT_INFO[variant].title}, with {ai} AI {ai === 1 ? 'player' : 'players'} filling empty seats. You can change both in the room.
            </p>
            <GameButton label="Create room" tone="green" disabled={!clean} onClick={() => go({ t: 'create', name: clean, variant, ai })} />
          </motion.section>
        )}
        <motion.section className="panel" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 }}>
          <h2>Join a table</h2>
          <p>Enter the 4-letter code your host shared.</p>
          <input
            className="code-input"
            value={code}
            maxLength={4}
            placeholder="ABCD"
            autoCapitalize="characters"
            spellCheck={false}
            aria-label="Room code"
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
          />
          <GameButton label="Join" tone="purple" disabled={!clean || code.length !== 4} onClick={() => go({ t: 'join', code, name: clean })} />
        </motion.section>
      </div>
    </div>
  );
}

/** A live room: the waiting room before a round, the table during one. */
export function OnlineRoom({ first, onExit }: { first: ClientMessage; onExit: () => void }) {
  const online = useOnline(first);
  const { room, me, game, status, error } = online;
  const source = useOnlineTable(game, me, online.play);
  const exit = () => {
    online.leave();
    onExit();
  };

  let body;
  if (!room || !me) {
    body = (
      <div className="lobby online online--center">
        <h1 className="online__title">{error ?? (status === 'closed' ? 'Could not reach the server' : 'Connecting…')}</h1>
        {(error || status === 'closed') && <GameButton label="Back" tone="red" onClick={exit} />}
      </div>
    );
  } else if (game && source) {
    const isHost = room.hostId === me;
    body = (
      <Table
        key={game.round}
        source={source}
        config={game.config}
        insight={false}
        onInsight={() => {}}
        totals={game.totals}
        onRoundEnd={() => {}}
        onNextRound={() => online.send({ t: 'next' })}
        onLobby={exit}
        resultLobby={isHost ? { label: 'Room', onClick: () => online.send({ t: 'lobby' }) } : undefined}
        canAgain={isHost}
        againLabel={game.config.variant === 'holdem' ? 'Next hand' : 'Next round'}
        tableLabel={`Room ${room.code}`}
      />
    );
  } else {
    body = <WaitingRoom room={room} me={me} watching={game !== null} onSend={online.send} onExit={exit} />;
  }

  return (
    <>
      {body}
      {room && me && <ChatDock messages={online.chat} me={me} onSend={(text) => online.send({ t: 'chat', text })} />}
      <AnimatePresence>
        {room && (status === 'reconnecting' || error) && (
          <motion.div
            key="net"
            className="toast"
            role="alert"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            onClick={online.clearError}
          >
            {status === 'reconnecting' ? 'Connection lost. Reconnecting…' : error}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function WaitingRoom({
  room,
  me,
  watching,
  onSend,
  onExit,
}: {
  room: RoomInfo;
  me: string;
  /** A round is on and you are not in it: you are dealt in next round. */
  watching: boolean;
  onSend: (msg: ClientMessage) => void;
  onExit: () => void;
}) {
  const isHost = room.hostId === me;
  const host = room.members.find((m) => m.id === room.hostId);
  const [, max] = VARIANT_INFO[room.variant].players;
  const humans = room.members.length;
  const link = `${window.location.origin}/?room=${room.code}`;
  const [inviteStatus, setInviteStatus] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setInviteStatus('Invite link copied.');
    } catch {
      setInviteStatus('Select the link above to copy it.');
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: 'Patthalu', text: `Join my table · ${room.code}`, url: link });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) await copy();
    }
  };
  const configure = (variant: VariantId, ai: number, settings?: Partial<RoomSettings>) => onSend({ t: 'configure', variant, ai, settings });
  const set = (settings: Partial<RoomSettings>) => configure(room.variant, room.ai, settings);
  const { closedJoker, declareRule, turnSeconds } = room.settings;
  const drawGame = room.variant === 'least-count' || room.variant === 'rummy-13';
  const summary = [
    drawGame ? (closedJoker ? 'Closed joker' : 'Open joker') : null,
    room.variant === 'rummy-13' ? (declareRule === 'pure-4-3' ? 'Declare with 4 + 3 pure' : 'Classic declare') : null,
    turnSeconds ? `${turnSeconds} s turns` : 'No turn limit',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="lobby online">
      <header className="online__head">
        <button type="button" className="round-btn" onClick={onExit} aria-label="Leave room">
          <Icon.exit />
        </button>
        <h1 className="online__title">{VARIANT_INFO[room.variant].title}</h1>
      </header>

      <div className="room-code">
        <small>Room code</small>
        <b>{room.code}</b>
        <div className="room-code__link">
          <code>{link}</code>
          <button type="button" onClick={copy}>
            Copy link
          </button>
          {typeof navigator.share === 'function' && <button type="button" onClick={share}>Share invite</button>}
        </div>
        {inviteStatus && <span role="status">{inviteStatus}</span>}
      </div>

      <div className="online__cards">
        <section className="panel panel--wide">
          <h2>
            At the table · {humans + room.ai}/{max}
          </h2>
          <ul className="members">
            {room.members.map((m) => (
              <li key={m.id} data-away={!m.connected}>
                <Avatar name={m.name} hue={m.hue} small />
                <span>
                  {m.name}
                  {m.id === me && ' (you)'}
                </span>
                {m.id === room.hostId && <em>host</em>}
                {!m.connected && <em className="away">away</em>}
              </li>
            ))}
            {Array.from({ length: room.ai }, (_, i) => (
              <li key={`ai${i}`} className="members__ai">
                <span className="members__bot">AI</span>
                <span>Computer player</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          {watching ? (
            <>
              <h2>Round in progress</h2>
              <p>You'll be dealt in when {host?.name ?? 'the host'} starts the next round.</p>
              <p className="settings-summary">{summary}</p>
            </>
          ) : isHost ? (
            <>
              <h2>Game</h2>
              <div className="chips-row" role="radiogroup" aria-label="Game">
                {ORDER.map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={v === room.variant} className="chip-btn" onClick={() => configure(v, room.ai)}>
                    {VARIANT_INFO[v].title}
                  </button>
                ))}
              </div>
              <div className="stepper">
                AI players
                <button type="button" aria-label="Fewer AI players" disabled={room.ai <= 0} onClick={() => configure(room.variant, room.ai - 1)}>
                  −
                </button>
                <output aria-live="polite">{room.ai}</output>
                <button type="button" aria-label="More AI players" disabled={humans + room.ai >= max} onClick={() => configure(room.variant, room.ai + 1)}>
                  +
                </button>
              </div>
              <div className="settings">
                {drawGame && (
                  <>
                    <span>Joker</span>
                    <div className="chips-row" role="radiogroup" aria-label="Joker">
                      <button type="button" role="radio" aria-checked={!closedJoker} className="chip-btn" onClick={() => set({ closedJoker: false })}>
                        Open
                      </button>
                      <button type="button" role="radio" aria-checked={closedJoker} className="chip-btn" title="Hidden until you hold a 4-card and a 3-card pure sequence" onClick={() => set({ closedJoker: true })}>
                        Closed
                      </button>
                    </div>
                  </>
                )}
                {room.variant === 'rummy-13' && (
                  <>
                    <span>Declare</span>
                    <div className="chips-row" role="radiogroup" aria-label="Declaration rule">
                      <button type="button" role="radio" aria-checked={declareRule === 'classic'} className="chip-btn" title="Two sequences, one of them pure" onClick={() => set({ declareRule: 'classic' })}>
                        Classic
                      </button>
                      <button type="button" role="radio" aria-checked={declareRule === 'pure-4-3'} className="chip-btn" title="Two pure sequences: one of 4+ cards, one of 3+" onClick={() => set({ declareRule: 'pure-4-3' })}>
                        4 + 3 pure
                      </button>
                    </div>
                  </>
                )}
                <span>Turn time</span>
                <div className="chips-row" role="radiogroup" aria-label="Turn time">
                  {TURN_SECONDS_CHOICES.map((sec) => (
                    <button key={sec} type="button" role="radio" aria-checked={turnSeconds === sec} className="chip-btn" onClick={() => set({ turnSeconds: sec })}>
                      {sec === 0 ? 'Off' : `${sec}s`}
                    </button>
                  ))}
                </div>
              </div>
              <GameButton label="Deal" tone="green" className="gbtn--deal" disabled={humans + room.ai < 2} onClick={() => onSend({ t: 'start' })} />
              {humans + room.ai < 2 && <p>Share the code, or add an AI player to start.</p>}
            </>
          ) : (
            <>
              <h2>Waiting for {host?.name ?? 'the host'}</h2>
              <p>The host picks the game and deals. Friends can still join with the code.</p>
              <p className="settings-summary">{summary}</p>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
