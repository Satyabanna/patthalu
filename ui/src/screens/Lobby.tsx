import { parseCard } from '@engine/core/Card';
import { motion } from 'framer-motion';
import { useState } from 'react';
import { GameButton, Toggle } from '../components/bits';
import { PlayingCard } from '../components/PlayingCard';
import { VARIANT_INFO, VariantId } from '../game/session';

const ART: Record<VariantId, string[]> = {
  'least-count': ['2C', '3H', '4H', 'JK'],
  'rummy-13': ['5H', '6H', '7H', '8H'],
  'teen-patti': ['AS', 'AH', 'AD'],
  holdem: ['10S', 'JS', 'QS', 'KS', 'AS'],
};

const ORDER: VariantId[] = ['least-count', 'rummy-13', 'teen-patti', 'holdem'];

export function Lobby({
  initialVariant,
  initialOpponents,
  insight,
  onInsight,
  onStart,
  onFriends,
}: {
  initialVariant: VariantId;
  initialOpponents: number;
  insight: boolean;
  onInsight: (on: boolean) => void;
  onStart: (variant: VariantId, opponents: number) => void;
  onFriends: (variant: VariantId, opponents: number) => void;
}) {
  const [variant, setVariant] = useState(initialVariant);
  const [opponents, setOpponents] = useState(initialOpponents);
  const maxOpponents = VARIANT_INFO[variant].players[1] - 1;
  const clamped = Math.min(opponents, maxOpponents);

  return (
    <div className="lobby">
      <motion.div className="logo" initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }}>
        <div className="logo__fan" aria-hidden>
          {['AS', 'KH', 'QD'].map((code, i) => (
            <PlayingCard key={code} card={parseCard(code)} size="mini" initial={{ rotate: 0 }} animate={{ rotate: (i - 1) * 18 }} transition={{ delay: 0.2 + i * 0.08, type: 'spring' }} />
          ))}
        </div>
        <div>
          <h1>Patthalu</h1>
          <p>Least Count · 13-Card Rummy · Teen Patti · Hold'em, against a smart offline AI</p>
        </div>
      </motion.div>

      <div className="games" role="radiogroup" aria-label="Choose a game">
        {ORDER.map((id, t) => {
          const v = VARIANT_INFO[id];
          const cards = ART[id];
          const chosen = id === variant;
          return (
            <motion.button
              key={id}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-pressed={chosen}
              className="game-tile"
              onClick={() => setVariant(id)}
              onDoubleClick={() => onStart(id, Math.min(opponents, v.players[1] - 1))}
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 + t * 0.08 }}
            >
              <div className="game-tile__art" aria-hidden>
                {cards.map((code, i) => {
                  const mid = (cards.length - 1) / 2;
                  return (
                    <PlayingCard
                      key={code}
                      card={parseCard(code)}
                      size="pile"
                      style={{ marginLeft: -52 + (i - mid) * (cards.length > 4 ? 30 : 40), top: Math.abs(i - mid) * 10 }}
                      animate={{ rotate: (i - mid) * (chosen ? 12 : 8) }}
                      transition={{ type: 'spring', stiffness: 200, damping: 18 }}
                    />
                  );
                })}
              </div>
              {chosen && <span className="game-tile__check">✓</span>}
              <div className="game-tile__body">
                <h2>{v.title}</h2>
                <p>{v.tagline}</p>
              </div>
            </motion.button>
          );
        })}
      </div>

      <div className="setup">
        <div className="stepper">
          Opponents
          <button type="button" aria-label="Fewer opponents" disabled={clamped <= 1} onClick={() => setOpponents(clamped - 1)}>
            −
          </button>
          <output aria-live="polite">{clamped}</output>
          <button type="button" aria-label="More opponents" disabled={clamped >= maxOpponents} onClick={() => setOpponents(clamped + 1)}>
            +
          </button>
        </div>
        <Toggle label="AI insight" on={insight} onChange={onInsight} />
        <GameButton label="Play" tone="green" className="gbtn--start" onClick={() => onStart(variant, clamped)} />
        <GameButton label="With friends" sub="online" tone="purple" className="gbtn--friends" onClick={() => onFriends(variant, clamped)} />
      </div>

      <p className="lobby__foot">Play: against the AI in your browser, works offline. With friends: host a room and share the code.</p>
    </div>
  );
}
