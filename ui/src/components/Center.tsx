import { Card } from '@engine/core/Card';
import { DrawDiscardState } from '@engine/core/DrawDiscard';
import { PokerState } from '@engine/variants/Poker';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { DISCARD_CENTER, Point, POT_CENTER } from '../game/layout';
import { TableEvent } from '../game/session';
import { Icon } from './bits';
import { PlayingCard } from './PlayingCard';

/** Small stable tilt per card so the open pile looks tossed, not stacked. */
const tilt = (id: string) => ((id.charCodeAt(0) * 7 + id.charCodeAt(1) * 13 + id.length * 5) % 17) - 8;

/** Deck with the wild cut card peeking out, and the open discard pile. Both glow when you can draw. */
export function DeckAndDiscard({
  state,
  canDrawStock,
  canDrawDiscard,
  onDraw,
  incomingFrom,
}: {
  state: DrawDiscardState;
  canDrawStock: boolean;
  canDrawDiscard: boolean;
  onDraw: (source: 'stock' | 'discard') => void;
  /** Seat the newest discard came from, so it flies in from there. */
  incomingFrom?: Point;
}) {
  const top = state.discardPile.slice(-3);
  const stackDepth = Math.min(4, Math.ceil(state.stock.length / 12));
  return (
    <div className="center">
      <button
        type="button"
        className="pile"
        data-active={canDrawStock}
        disabled={!canDrawStock}
        onClick={() => onDraw('stock')}
        aria-label={`Draw from the deck, ${state.stock.length} cards left`}
      >
        <div className="deck">
          {state.wildCard &&
            (state.wildCard.id.startsWith('hidden') ? (
              <div className="deck__wild deck__wild--closed" title="Closed joker: you see it once you hold a 4-card and a 3-card pure sequence">
                <PlayingCard faceDown size="pile" />
                <span className="deck__closed">Closed joker</span>
              </div>
            ) : (
              <div className="deck__wild" title="Wild joker: every card of this rank is a joker">
                <PlayingCard card={state.wildCard} size="pile" wild />
              </div>
            ))}
          <div className="deck__stack">
            {Array.from({ length: Math.max(1, stackDepth) }, (_, i) => (
              <PlayingCard key={i} faceDown size="pile" style={{ right: i * 3, top: -i * 2 }} />
            ))}
          </div>
        </div>
        <span className="pile__caption">Deck · {state.stock.length}</span>
      </button>

      <button
        type="button"
        className="pile"
        data-active={canDrawDiscard}
        disabled={!canDrawDiscard}
        onClick={() => onDraw('discard')}
        aria-label="Pick up the open card"
      >
        <div className="discard-stack">
          {top.length === 0 && <div className="empty-slot">Open card</div>}
          <AnimatePresence initial={false}>
            {top.map((card: Card, i) => {
              const newest = i === top.length - 1;
              const from = newest && incomingFrom ? { x: incomingFrom.x - DISCARD_CENTER.x, y: incomingFrom.y - DISCARD_CENTER.y, scale: 0.5, opacity: 0 } : undefined;
              return (
                <PlayingCard
                  key={card.id}
                  layoutId={card.id}
                  card={card}
                  size="pile"
                  wild={card.rank === state.wildRank}
                  initial={from}
                  animate={{ x: 0, y: 0, scale: 1, opacity: 1, rotate: newest ? 0 : tilt(card.id) }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                  style={{ zIndex: i }}
                />
              );
            })}
          </AnimatePresence>
        </div>
        <span className="pile__caption">Open card</span>
      </button>
    </div>
  );
}

const STREET_NAMES: Record<PokerState['street'], string> = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', finished: 'Showdown' };

/** Hold'em centre: five board slots that flip up street by street, and the pot. */
export function PokerBoard({ state }: { state: PokerState }) {
  const pot = state.seats.reduce((sum, s) => sum + s.total, 0);
  return (
    <div className="board" aria-label={`Board, pot ${pot}`}>
      <div className="board__cards">
        {Array.from({ length: 5 }, (_, i) => {
          const card = state.board[i];
          return card ? (
            <PlayingCard
              key={card.id}
              card={card}
              size="pile"
              initial={{ rotateY: 90, y: -16, opacity: 0 }}
              animate={{ rotateY: 0, y: 0, opacity: 1 }}
              transition={{ duration: 0.4, delay: (i < 3 ? i : 0) * 0.12 }}
            />
          ) : (
            <div key={`slot-${i}`} className="empty-slot board__slot" aria-hidden />
          );
        })}
      </div>
      <div className="board__meta">
        <motion.span className="pot__amount pot__amount--small" key={pot} initial={{ scale: 1.15 }} animate={{ scale: 1 }}>
          <span style={{ width: 26, height: 26, color: 'var(--gold)', display: 'inline-flex' }}>
            <Icon.chip />
          </span>
          {pot}
        </motion.span>
        <span className="pot__meta">
          {STREET_NAMES[state.street]} · blinds {state.smallBlind}/{state.bigBlind}
        </span>
      </div>
    </div>
  );
}

const CHIP_COLORS = ['#e8392c', '#3388f0', '#2fb344', '#f39a1d', '#a466ee', '#111'];

export function Pot({ pot, stake, limit }: { pot: number; stake: number; limit: number }) {
  // Stack heights grow roughly with the log of the pot so big pots look big without overflowing.
  const stacks = Math.min(6, 1 + Math.floor(Math.log2(Math.max(1, pot)) / 1.6));
  return (
    <div className="pot" aria-live="polite">
      <div className="chips" aria-hidden>
        {Array.from({ length: stacks }, (_, s) => (
          <div className="chip-stack" key={s}>
            {Array.from({ length: 3 + ((s * 5 + pot) % 4) }, (_, i) => (
              <span className="chip" key={i} style={{ background: CHIP_COLORS[(s + i) % CHIP_COLORS.length] }} />
            ))}
          </div>
        ))}
      </div>
      <motion.div className="pot__amount" key={pot} initial={{ scale: 1.15 }} animate={{ scale: 1 }}>
        <span style={{ width: 34, height: 34, color: 'var(--gold)', display: 'inline-flex' }}>
          <Icon.chip />
        </span>
        {pot}
      </motion.div>
      <span className="pot__meta">
        Stake {stake} · limit {limit}
      </span>
    </div>
  );
}

/** Chips that fly from a seat to the pot whenever someone bets. */
export function ChipFlights({ events, seatOf }: { events: TableEvent[]; seatOf: (playerId: string) => Point }) {
  const [flights, setFlights] = useState<TableEvent[]>([]);
  const latest = events.at(-1);
  useEffect(() => {
    if (latest?.amount) setFlights((f) => [...f, latest]);
  }, [latest]);
  return (
    <>
      {flights.map((event) => {
        const from = seatOf(event.playerId);
        return (
          <motion.div
            key={event.key}
            className="flight"
            initial={{ left: from.x - 17, top: from.y - 17, scale: 1, opacity: 1 }}
            animate={{ left: POT_CENTER.x - 17, top: POT_CENTER.y - 40, scale: 0.7, opacity: 0.2 }}
            transition={{ duration: 0.65, ease: [0.3, 0.7, 0.4, 1] }}
            onAnimationComplete={() => setFlights((f) => f.filter((x) => x.key !== event.key))}
          >
            <span className="chip-token" style={{ display: 'block', background: CHIP_COLORS[event.key % CHIP_COLORS.length] }} />
          </motion.div>
        );
      })}
    </>
  );
}
