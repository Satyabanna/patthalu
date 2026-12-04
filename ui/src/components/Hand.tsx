import { motion } from 'framer-motion';
import { HandLayout } from '../game/hands';
import { DECK_CENTER, HAND_CENTER } from '../game/layout';
import { cardName, PlayingCard } from './PlayingCard';

/** Widest the hand may get on the stage before it is scaled down. */
const MAX_HAND_WIDTH = 1340;

/**
 * Your hand, split into labelled groups (pure sequence, set, loose…). Cards share a layoutId
 * with the open pile, so a discard flies to the pile and a pick-up flies back.
 */
export function Hand({
  layout,
  wildRank,
  selected,
  selectable,
  onToggle,
  big,
  fromDeck,
  top,
}: {
  layout: HandLayout;
  wildRank: number | null;
  selected: string[];
  selectable: boolean;
  onToggle: (cardId: string) => void;
  big?: boolean;
  /** Cards that just came off the deck (the deal, or a stock draw) and should fly in from it. */
  fromDeck: ReadonlySet<string>;
  /** Override the vertical position (px on the stage). */
  top?: number;
}) {
  const count = layout.groups.reduce((n, g) => n + g.cards.length, 0);
  const density = big ? 'hand--wide' : count <= 8 ? 'hand--roomy' : '';
  // Many small player-made groups can outgrow the felt: shrink the whole hand to fit (see .hand-card margins).
  const step = big ? 134 : count <= 8 ? 82 : 66;
  const width = layout.groups.reduce((w, g) => w + 116 + (g.cards.length - 1) * step, 0) + 26 * (layout.groups.length - 1);
  const scale = Math.min(1, MAX_HAND_WIDTH / width);
  let order = 0;
  return (
    <div
      className={`hand ${density}`}
      style={{ ...(top !== undefined ? { top } : big ? { top: 528 } : {}), ...(scale < 1 ? { transform: `scale(${scale})`, transformOrigin: 'top center' } : {}) }}
    >
      {layout.groups.map((group) => (
        <motion.div layout className="hand-group" key={group.key} transition={{ type: 'spring', stiffness: 300, damping: 30 }}>
          <div className="hand-group__cards">
            {group.cards.map((card) => {
              const isSelected = selected.includes(card.id);
              const fresh = fromDeck.has(card.id);
              const i = fresh ? order++ : 0;
              return (
                <motion.button
                  type="button"
                  key={card.id}
                  layout
                  className="hand-card"
                  data-selectable={selectable}
                  data-selected={isSelected}
                  aria-pressed={selectable ? isSelected : undefined}
                  aria-label={layout.faceDown ? 'Your face-down card' : cardName(card)}
                  disabled={!selectable}
                  onClick={() => onToggle(card.id)}
                  initial={fresh ? { x: DECK_CENTER.x - HAND_CENTER.x, y: DECK_CENTER.y - HAND_CENTER.y, opacity: 0, scale: 0.7 } : false}
                  animate={{ x: 0, y: isSelected ? -30 : 0, opacity: 1, scale: 1 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 28, delay: i * 0.025 }}
                  whileHover={selectable && !isSelected ? { y: -12 } : undefined}
                >
                  <PlayingCard
                    key={layout.faceDown ? 'back' : 'face'}
                    layoutId={card.id}
                    card={card}
                    faceDown={layout.faceDown}
                    size={big ? 'big' : 'hand'}
                    wild={card.rank === wildRank}
                    initial={big ? { rotateY: 90 } : false}
                    animate={{ rotateY: 0 }}
                    transition={{ duration: 0.35, delay: i * 0.08 }}
                  />
                </motion.button>
              );
            })}
          </div>
          {group.label && (
            <div className="group-label" data-tone={group.tone}>
              {group.label}
            </div>
          )}
        </motion.div>
      ))}
    </div>
  );
}
