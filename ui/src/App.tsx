import { PlayerId } from '@engine/core/RulesInterface';
import { isArenaGame } from '@engine/arena/registry';
import { lazy, Suspense, useCallback, useState } from 'react';
import { Stage } from './components/Stage';
import { hasSeat } from './game/online';
import { ClientMessage } from './game/protocol';
import { GameConfig, HUMAN, nextPokerSession, POKER_STARTING_STACK, PokerSession, VariantId } from './game/session';
import { Lobby } from './screens/Lobby';
import { OnlineEntry, OnlineRoom } from './screens/Online';
import { Station } from './screens/Station';
import { LocalTable } from './screens/Table';

const newSeed = () => Math.floor(Math.random() * 2 ** 31);
const Arena = lazy(() => import('./screens/Arena').then((module) => ({ default: module.Arena })));

/** Reads ?variant=…&opponents=…&seed=… so a table can be linked to (and screenshotted) directly. */
function fromUrl(): GameConfig | null {
  const q = new URLSearchParams(window.location.search);
  const variant = q.get('variant') as VariantId | null;
  if (!variant || !['least-count', 'rummy-13', 'teen-patti', 'holdem'].includes(variant)) return null;
  const poker = variant === 'holdem' ? { stacks: {}, button: HUMAN } : undefined;
  return { variant, opponents: Number(q.get('opponents') ?? 3), seed: Number(q.get('seed') ?? newSeed()), poker };
}

/** Online screens: the name/code form, then the live room. */
type OnlineScreen = { step: 'entry'; code?: string } | { step: 'room'; first: ClientMessage };

function onlineFromUrl(): OnlineScreen | null {
  const code = new URLSearchParams(window.location.search).get('room')?.toUpperCase().slice(0, 4);
  if (!code) return null;
  // Refreshed mid-game: this tab still holds its seat token, so go straight back in.
  if (hasSeat(code)) return { step: 'room', first: { t: 'join', code, name: localStorage.getItem('patthalu:name') ?? '' } };
  return { step: 'entry', code };
}

export function App() {
  const [config, setConfig] = useState<GameConfig | null>(fromUrl);
  const [online, setOnline] = useState<OnlineScreen | null>(onlineFromUrl);
  const [lastPick, setLastPick] = useState<{ variant: VariantId; opponents: number }>({ variant: 'rummy-13', opponents: 3 });
  const [insight, setInsight] = useState(new URLSearchParams(window.location.search).has('insight'));
  const [totals, setTotals] = useState<Record<PlayerId, number>>({});

  // Hold'em session: stacks and the button carry over from hand to hand.
  const [poker, setPoker] = useState<PokerSession | undefined>(() => config?.poker);

  const start = (variant: VariantId, opponents: number) => {
    setLastPick({ variant, opponents });
    setTotals({});
    const session = variant === 'holdem' ? { stacks: {}, button: HUMAN } : undefined;
    setPoker(session);
    setConfig({ variant, opponents, seed: newSeed(), poker: session });
  };

  const onRoundEnd = useCallback((scores: Record<PlayerId, number>, button?: PlayerId) => {
    setTotals((t) => ({ ...t, ...Object.fromEntries(Object.entries(scores).map(([id, s]) => [id, (t[id] ?? 0) + s])) }));
    if (button !== undefined) {
      setPoker((p) => nextPokerSession(p, [HUMAN, 'ai1', 'ai2', 'ai3', 'ai4', 'ai5'], scores, button));
    }
  }, []);

  // The session ends when you bust, or when every opponent has.
  const stackOf = (id: PlayerId) => poker?.stacks[id] ?? POKER_STARTING_STACK;
  const opponentIds = Array.from({ length: config?.opponents ?? 0 }, (_, i) => `ai${i + 1}`);
  const pokerOver = poker !== undefined && (stackOf(HUMAN) <= 0 || opponentIds.every((id) => stackOf(id) <= 0));
  const nextRound = () => {
    if (!config) return;
    if (config.variant === 'holdem' && pokerOver) {
      // Busted, or everyone else is: start a fresh session.
      start(config.variant, config.opponents);
      return;
    }
    setConfig({ ...config, seed: newSeed(), poker });
  };

  const leaveOnline = () => {
    setOnline(null);
    // Drop ?room= so a refresh doesn't ask to join again.
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
  };

  const arenaGame = /^\/play\/([^/]+)\/?$/.exec(window.location.pathname)?.[1];
  if (arenaGame && isArenaGame(arenaGame)) return (
    <Suspense fallback={<div className="station"><main className="station-main" role="status">Loading game…</main></div>}>
      <Arena game={arenaGame} />
    </Suspense>
  );

  if (online) {
    return (
      <Stage>
        {online.step === 'entry' ? (
          <OnlineEntry variant={lastPick.variant} ai={Math.max(0, lastPick.opponents - 1)} code={online.code} onBack={leaveOnline} onGo={(first) => setOnline({ step: 'room', first })} />
        ) : (
          <OnlineRoom first={online.first} onExit={leaveOnline} />
        )}
      </Stage>
    );
  }

  if (!config && !/^\/patthalu\/?$/.test(window.location.pathname)) return <Station />;

  return (
    <Stage>
      {config ? (
        <LocalTable
          key={config.seed}
          config={config}
          insight={insight}
          onInsight={setInsight}
          totals={totals}
          onRoundEnd={onRoundEnd}
          onNextRound={nextRound}
          againLabel={config.variant === 'holdem' && pokerOver ? 'New session' : undefined}
          onLobby={() => setConfig(null)}
        />
      ) : (
        <>
          <a className="station-return" href="/">gameZ.station</a>
          <Lobby initialVariant={lastPick.variant} initialOpponents={lastPick.opponents} insight={insight} onInsight={setInsight}
            onStart={start}
            onFriends={(variant, opponents) => {
              setLastPick({ variant, opponents });
              setOnline({ step: 'entry' });
            }}
          />
        </>
      )}
    </Stage>
  );
}
