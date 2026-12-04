import { DrawDiscardState } from '@engine/core/DrawDiscard';
import { PlayerId } from '@engine/core/RulesInterface';
import { PokerRules, PokerState } from '@engine/variants/Poker';
import { TeenPattiRules, TeenPattiState } from '@engine/variants/TeenPatti';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, GameButton, Icon, Toggle } from '../components/bits';
import { ChipFlights, DeckAndDiscard, PokerBoard, Pot } from '../components/Center';
import { Hand } from '../components/Hand';
import { ConfirmDialog, InsightPanel, ResultModal, RulesSheet } from '../components/Overlays';
import { Seat, SeatStatus } from '../components/Seat';
import { ActionButton, toggleSelection, turnUi } from '../game/actions';
import { canGroup, customLayout, groupSelected, layoutHand, sortedArrangement, syncArrangement } from '../game/hands';
import { HUMAN_SEAT, Point, seatPositions } from '../game/layout';
import { GameConfig, TableEvent, VARIANT_INFO } from '../game/session';
import { TableSource, useGame } from '../game/useGame';

/** Teen Patti players start each session with this many chips. */
export const STARTING_CHIPS = 1000;

/** A table against the offline AI, run entirely in the browser. */
export function LocalTable(props: Omit<Parameters<typeof Table>[0], 'source'>) {
  const source = useGame(props.config);
  return <Table {...props} source={source} />;
}

export function Table({
  source,
  config,
  insight,
  onInsight,
  totals,
  onRoundEnd,
  onNextRound,
  onLobby,
  againLabel,
  canAgain = true,
  tableLabel,
  resultLobby,
}: {
  source: TableSource;
  config: GameConfig;
  insight: boolean;
  onInsight: (on: boolean) => void;
  totals: Record<PlayerId, number>;
  /** For Hold'em, also reports who had the button so the next hand can move it on. */
  onRoundEnd: (scores: Record<PlayerId, number>, button?: PlayerId) => void;
  onNextRound: () => void;
  onLobby: () => void;
  againLabel?: string;
  /** Online, only the host deals the next round. */
  canAgain?: boolean;
  tableLabel?: string;
  /** Replaces the result screen's Lobby button (online: back to the waiting room). */
  resultLobby?: { label: string; onClick: () => void };
}) {
  const { rules, players, state, events, play, current, over, me, scores, online, turnClock } = source;
  const info = VARIANT_INFO[config.variant];
  const isTeenPatti = rules instanceof TeenPattiRules;
  const isPoker = rules instanceof PokerRules;
  const bigTable = isTeenPatti || isPoker;
  const nameOf = (id: PlayerId) => players.find((p) => p.id === id)?.name ?? id;

  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<ActionButton | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [resultOpen, setResultOpen] = useState(false);

  // Least Count and Rummy: your hand stays exactly as you arranged it. Sort regroups it once (dealt
  // sorted); the button then stays off until the hand changes or you make a group.
  const groupable = canGroup(rules);
  const [sortedHand] = useState(() => (groupable ? sortedArrangement(rules, state, me) : null));
  const [arrangement, setArrangement] = useState<string[][] | null>(sortedHand?.groups ?? null);
  const [looseIds, setLooseIds] = useState<ReadonlySet<string>>(() => new Set(sortedHand?.looseIds));
  const [sorted, setSorted] = useState(true);
  const myHandIds = groupable ? (state as DrawDiscardState).seats.find((s) => s.id === me)!.hand.map((c) => c.id) : [];
  const handKey = [...myHandIds].sort().join();
  const lastHandKey = useRef(handKey);
  useEffect(() => {
    if (lastHandKey.current === handKey) return;
    lastHandKey.current = handKey;
    setSorted(false);
  }, [handKey]);
  const sortNow = () => {
    const next = sortedArrangement(rules, state, me);
    setArrangement(next.groups);
    setLooseIds(new Set(next.looseIds));
    setSorted(true);
  };

  // A move elsewhere at the table keeps your selection (you may be mid-way through grouping);
  // cards that left your hand drop out of it. Other games clear it.
  useEffect(() => {
    if (!groupable) return setSelected([]);
    const inHand = new Set(myHandIds);
    setSelected((sel) => sel.filter((id) => inHand.has(id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const waitingFor = over ? 'the results' : current && current !== me ? nameOf(current) : null;
  const ui = useMemo(() => turnUi(rules, state, me, selected, waitingFor), [rules, state, selected, waitingFor]);
  const synced = useMemo(() => (arrangement ? syncArrangement(arrangement, myHandIds) : null), [arrangement, state]); // eslint-disable-line react-hooks/exhaustive-deps
  const hand = useMemo(() => (synced ? customLayout(rules, state, me, synced, looseIds) : layoutHand(rules, state, me)), [rules, state, synced, looseIds]);
  const groupNow = () => {
    setArrangement(groupSelected(synced ?? hand.groups.map((g) => g.cards.map((c) => c.id)), selected));
    setSelected([]);
    setSorted(false);
  };

  // Cards that just came off the deck fly in from it: the whole hand on the deal, then stock draws.
  const handIds = hand.groups.flatMap((g) => g.cards.map((c) => c.id));
  const seenIds = useRef<Set<string> | null>(null);
  const lastEvent = events.at(-1);
  const fromDeck = useMemo(() => {
    const prev = seenIds.current;
    if (!prev) return new Set(handIds);
    const drewFromStock = lastEvent?.playerId === me && lastEvent.kind === 'draw-stock';
    return new Set(drewFromStock ? handIds.filter((id) => !prev.has(id)) : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  useEffect(() => {
    seenIds.current = new Set(handIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Settle the round once, then give the last animation a moment before the results.
  const settled = useRef(false);
  useEffect(() => {
    if (!over || settled.current) return;
    settled.current = true;
    const final = state as PokerState;
    onRoundEnd(scores ?? {}, isPoker ? final.seats[final.button].id : undefined);
    const timer = setTimeout(() => setResultOpen(true), 1300);
    return () => clearTimeout(timer);
  }, [over, state, scores, onRoundEnd, isPoker]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  // Everyone else, clockwise from your left.
  const myIndex = players.findIndex((p) => p.id === me);
  const opponents = [...players.slice(myIndex + 1), ...players.slice(0, myIndex)];
  const myInfo = players[myIndex];
  const positions = seatPositions(opponents.length);
  const seatOf = (id: PlayerId): Point => (id === me ? HUMAN_SEAT : positions[opponents.findIndex((p) => p.id === id)]);
  const lastBy = (id: PlayerId): TableEvent | undefined => [...events].reverse().find((e) => e.playerId === id);
  const lastAiEvent = [...events].reverse().find((e) => e.decision);

  const run = (move: unknown) => {
    void Promise.resolve(play(move)).then((result) => {
      if (!result.ok) setToast(result.reason);
    });
    setSelected([]);
  };
  const press = (button: ActionButton) => {
    if (button.id === 'group') return groupNow();
    if (button.id === 'sort') return sortNow();
    return button.confirm ? setConfirm(button) : run(button.move);
  };
  const buttons: ActionButton[] = groupable
    ? [
        { id: 'group', label: 'Group', sub: selected.length >= 2 ? `${selected.length} cards` : undefined, tone: 'green', move: null, enabled: selected.length >= 2 },
        ...ui.buttons,
        { id: 'sort', label: 'Sort', sub: sorted ? 'sorted' : undefined, tone: 'purple', move: null, enabled: !sorted },
      ]
    : ui.buttons;
  const hint =
    groupable && selected.length >= 2
      ? `${selected.length} cards selected: press Group to make your own stack${waitingFor === null ? ', or keep one to discard' : ''}`
      : ui.hint;

  const myTotal = totals[me] ?? 0;
  const tp = state as TeenPattiState;
  const dd = state as DrawDiscardState;
  const pk = state as PokerState;
  const myPokerSeat = isPoker ? pk.seats.find((s) => s.id === me) : undefined;
  const half = Math.ceil(buttons.length / 2);
  const incomingFrom = lastEvent?.kind === 'discard' && lastEvent.playerId !== me ? seatOf(lastEvent.playerId) : undefined;

  return (
    <>
      <header className="topbar">
        <button type="button" className="round-btn" onClick={onLobby} aria-label="Leave table">
          <Icon.exit />
        </button>
        <div className="topbar__title">
          <strong>{info.title}</strong>
          <span>{tableLabel ?? `Table #${config.seed.toString(36).toUpperCase()}`}</span>
        </div>
        <div className="topbar__spacer" />
        {!online && <Toggle label="AI insight" on={insight} onChange={onInsight} />}
        <div className="bank">
          {bigTable ? <Icon.bank /> : <Icon.trophy />}
          <div>
            <small>{isPoker ? 'Your stack' : isTeenPatti ? 'Your chips' : 'Your total'}</small>
            <b>{isPoker ? myPokerSeat!.stack : isTeenPatti ? STARTING_CHIPS + myTotal : `${myTotal} pts`}</b>
          </div>
        </div>
        <button type="button" className="round-btn" onClick={() => setRulesOpen(true)} aria-label="How to play">
          <Icon.help />
        </button>
      </header>

      <div className="table-rail">
        <div className="table-felt" />
      </div>
      <span className="felt-brand">Patthalu</span>

      <div className="opponents">
        {isPoker &&
          opponents.map((p, i) => {
            const s = pk.seats.find((x) => x.id === p.id)!;
            return (
              <Seat
                key={p.id}
                player={p}
                at={positions[i]}
                isTurn={current === p.id}
                pill={
                  <>
                    <Icon.chip /> {s.stack}
                    {s.committed > 0 && <span style={{ color: 'var(--gold)' }}> · bet {s.committed}</span>}
                  </>
                }
                cardCount={s.folded ? 0 : 2}
                status={s.folded ? 'folded' : s.allIn ? 'all-in' : null}
                dealer={pk.seats[pk.button].id === p.id}
                lastEvent={lastBy(p.id)}
                clock={turnClock}
              />
            );
          })}

        {!isPoker && opponents.map((p, i) => {
          const seatState = isTeenPatti ? tp.seats.find((s) => s.id === p.id)! : dd.seats.find((s) => s.id === p.id)!;
          const status: SeatStatus = isTeenPatti ? ((s) => (s.packed ? 'packed' : s.seen ? 'seen' : 'blind'))(seatState as TeenPattiState['seats'][number]) : null;
          const total = totals[p.id] ?? 0;
          const pill = isTeenPatti ? (
            <>
              <Icon.chip /> {STARTING_CHIPS + total} · in {(seatState as TeenPattiState['seats'][number]).contributed}
            </>
          ) : (
            <>
              <Icon.trophy /> {total} pts
            </>
          );
          return (
            <Seat
              key={p.id}
              player={p}
              at={positions[i]}
              isTurn={current === p.id}
              pill={pill}
              cardCount={isTeenPatti ? 3 : seatState.hand.length}
              status={status}
              lastEvent={lastBy(p.id)}
              clock={turnClock}
            />
          );
        })}
      </div>

      {isPoker ? (
        <>
          <PokerBoard state={pk} />
          <ChipFlights events={events} seatOf={seatOf} />
        </>
      ) : isTeenPatti ? (
        <>
          <Pot pot={tp.pot} stake={tp.stake} limit={(rules as TeenPattiRules).options.potLimit} />
          <ChipFlights events={events} seatOf={seatOf} />
        </>
      ) : (
        <DeckAndDiscard
          state={dd}
          canDrawStock={ui.canDrawStock}
          canDrawDiscard={ui.canDrawDiscard}
          onDraw={(source) => run({ type: 'draw', source })}
          incomingFrom={incomingFrom}
        />
      )}

      <AnimatePresence mode="wait">
        <motion.div
          key={hint}
          className="hint"
          data-yours={waitingFor === null}
          style={isTeenPatti ? { top: 466 } : isPoker ? { top: 506 } : undefined}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          role="status"
        >
          {hint}
        </motion.div>
      </AnimatePresence>

      <Hand
        layout={hand}
        wildRank={isTeenPatti ? null : dd.wildRank}
        selected={selected}
        selectable={groupable || ui.selection !== 'none'}
        onToggle={(id) =>
          setSelected((sel) => (groupable ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : toggleSelection(state, me, ui.selection, sel, id)))
        }
        big={bigTable}
        fromDeck={fromDeck}
        top={isPoker ? 556 : undefined}
      />

      <footer className="actionbar">
        <div className="actionbar__side actionbar__side--left">
          {buttons.slice(0, half).map((b) => (
            <GameButton key={b.id} label={b.label} sub={b.sub} tone={b.tone} disabled={!b.enabled} compact={buttons.length > 3} onClick={() => press(b)} />
          ))}
        </div>
        <div className="me">
          <Avatar name={myInfo.name} hue={myInfo.hue} turn={current === me} clock={current === me ? turnClock : null} />
          {isPoker && pk.seats[pk.button].id === me && <span className="dealer-chip dealer-chip--me">D</span>}
          <div className="me__score">
            <small>{online ? myInfo.name : 'You'}</small>
            <small>{hand.scoreLabel}</small>
            <b>{hand.scoreValue}</b>
          </div>
        </div>
        <div className="actionbar__side">
          {buttons.slice(half).map((b) => (
            <GameButton key={b.id} label={b.label} sub={b.sub} tone={b.tone} disabled={!b.enabled} compact={buttons.length > 3} onClick={() => press(b)} />
          ))}
        </div>
      </footer>

      <AnimatePresence>{insight && !online && <InsightPanel key="insight" rules={rules} event={lastAiEvent} players={players} raised={isPoker} />}</AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div key="toast" className="toast" role="alert" initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {toast}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {confirm?.confirm && (
          <ConfirmDialog
            key="confirm"
            {...confirm.confirm}
            onCancel={() => setConfirm(null)}
            onConfirm={() => {
              run(confirm.move);
              setConfirm(null);
            }}
          />
        )}
        {rulesOpen && <RulesSheet key="rules" title={info.title} rules={info.rules} onClose={() => setRulesOpen(false)} />}
        {resultOpen && <ResultModal key="result" rules={rules} state={state} players={players} totals={totals} me={me} onAgain={onNextRound} onLobby={resultLobby?.onClick ?? onLobby} lobbyLabel={resultLobby?.label} againLabel={againLabel} canAgain={canAgain} />}
      </AnimatePresence>
    </>
  );
}
