import { Card, cardColor, isPrintedJoker, rankLabel, Suit } from '@engine/core/Card';
import { HTMLMotionProps, motion } from 'framer-motion';

// U+FE0E keeps the suits as text glyphs instead of colour emoji.
const SUIT_GLYPH: Record<Suit, string> = { S: '♠︎', H: '♥︎', D: '♦︎', C: '♣︎' };
const SUIT_NAME: Record<Suit, string> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
const RANK_NAME: Record<string, string> = { A: 'ace', J: 'jack', Q: 'queen', K: 'king' };

export function suitGlyph(suit: Suit): string {
  return SUIT_GLYPH[suit];
}

export function cardName(card: Card): string {
  if (isPrintedJoker(card)) return 'joker';
  const label = rankLabel(card.rank);
  return `${RANK_NAME[label] ?? label} of ${SUIT_NAME[card.suit!]}`;
}

export type CardSize = 'hand' | 'pile' | 'mini' | 'big';

type Props = Omit<HTMLMotionProps<'div'>, 'children'> & {
  card?: Card;
  faceDown?: boolean;
  size?: CardSize;
  /** Mark cards of the wild rank as jokers. */
  wild?: boolean;
};

export function PlayingCard({ card, faceDown, size = 'hand', wild, className = '', ...motionProps }: Props) {
  const sizeClass = size === 'hand' ? '' : `pcard--${size}`;
  if (faceDown || !card) {
    return (
      <motion.div className={`pcard pcard--back ${sizeClass} ${className}`} aria-label="Face-down card" {...motionProps}>
        <span className="pcard__monogram">P</span>
      </motion.div>
    );
  }
  if (isPrintedJoker(card)) {
    return (
      <motion.div className={`pcard pcard--joker ${sizeClass} ${className}`} aria-label="Joker" {...motionProps}>
        <div className="pcard__joker">
          <span className="pcard__joker-star">★</span>
          <span className="pcard__joker-word">JOKER</span>
        </div>
      </motion.div>
    );
  }
  const red = cardColor(card) === 'red';
  const rank = rankLabel(card.rank);
  const suit = SUIT_GLYPH[card.suit!];
  return (
    <motion.div
      className={`pcard ${red ? 'pcard--red' : ''} ${sizeClass} ${className}`}
      aria-label={`${cardName(card)}${wild ? ', wild joker' : ''}`}
      {...motionProps}
    >
      <div className="pcard__corner">
        <span className="pcard__rank">{rank}</span>
        <span className="pcard__suit">{suit}</span>
      </div>
      <span className="pcard__watermark" aria-hidden>
        {suit}
      </span>
      <div className="pcard__foot" aria-hidden>
        <span className="pcard__rank">{rank}</span>
        <span className="pcard__suit">{suit}</span>
      </div>
      {wild && <span className="pcard__wild">JOKER</span>}
    </motion.div>
  );
}
