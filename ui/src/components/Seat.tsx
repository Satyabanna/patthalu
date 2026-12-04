import { AnimatePresence, motion } from 'framer-motion';
import { ReactNode } from 'react';
import { Point } from '../game/layout';
import { PlayerInfo, TableEvent } from '../game/session';
import type { TurnClock } from '../game/useGame';
import { Avatar } from './bits';
import { PlayingCard } from './PlayingCard';

export type SeatStatus = 'blind' | 'seen' | 'packed' | 'folded' | 'all-in' | null;

/** An opponent around the rail: avatar, name, a pill (score or chips), their face-down cards and last move. */
export function Seat({
  player,
  at,
  isTurn,
  pill,
  cardCount,
  status,
  lastEvent,
  dealer,
  clock,
}: {
  player: PlayerInfo;
  at: Point;
  isTurn: boolean;
  pill: ReactNode;
  cardCount: number;
  status: SeatStatus;
  lastEvent?: TableEvent;
  /** Holds the dealer button (Hold'em). */
  dealer?: boolean;
  clock?: TurnClock | null;
}) {
  const fan = Math.min(cardCount, 5);
  return (
    <div className="seat" style={{ left: at.x, top: at.y }} data-packed={status === 'packed' || status === 'folded'} data-bubble={at.y < 300 ? 'below' : 'above'} aria-label={`${player.name}${isTurn ? ', playing now' : ''}`}>
      <AnimatePresence>
        {lastEvent && status !== 'folded' && status !== 'packed' && (
          <motion.div
            key={lastEvent.key}
            className="bubble"
            initial={{ opacity: 0, y: 10, scale: 0.8 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 420, damping: 26 }}
          >
            {lastEvent.text}
            {lastEvent.cards.slice(0, 3).map((c) => (
              <PlayingCard key={c.id} card={c} size="mini" style={{ width: 38, height: 54, ['--w' as string]: '38px' }} />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <div style={{ position: 'relative' }}>
        {status && (
          <span className="status-tag" data-status={status}>
            {status}
          </span>
        )}
        <Avatar name={player.name} hue={player.hue} turn={isTurn} badge={cardCount > 0 ? cardCount : undefined} clock={isTurn ? clock : null} />
        {dealer && (
          <span className="dealer-chip" title="Dealer button">
            D
          </span>
        )}
        {fan > 0 && (
          <div className="seat__fan" data-side={at.x > 900 ? 'left' : 'right'} aria-hidden>
            {Array.from({ length: fan }, (_, i) => (
              <PlayingCard key={i} faceDown size="mini" style={{ rotate: (i - (fan - 1) / 2) * 7 }} />
            ))}
          </div>
        )}
      </div>
      <span className="seat__name">{player.name}</span>
      <span className="seat__pill">{pill}</span>
    </div>
  );
}
