import { describeMove, sortHand } from '@engine/cli/describe';
import { Card } from '@engine/core/Card';
import { DrawDiscardState } from '@engine/core/DrawDiscard';
import { PlayerId } from '@engine/core/RulesInterface';
import { LeastCountRules } from '@engine/variants/LeastCount';
import { PokerRules, PokerState } from '@engine/variants/Poker';
import { TeenPattiRules, TeenPattiState } from '@engine/variants/TeenPatti';
import { CATEGORY_LABELS, evaluateThreeCard } from '@engine/variants/ThreeCardHands';
import { motion } from 'framer-motion';
import { ReactNode } from 'react';
import { sortRun } from '../game/hands';
import { AnyRules, PlayerInfo, TableEvent } from '../game/session';
import { Avatar, GameButton } from './bits';
import { PlayingCard } from './PlayingCard';

function Modal({ children, small, label }: { children: ReactNode; small?: boolean; label: string }) {
  return (
    <motion.div className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div
        className={`modal ${small ? 'modal--small' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        initial={{ scale: 0.85, y: 30, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}

interface ResultRow {
  player: PlayerInfo;
  cards: Card[] | null;
  note: string;
  score: number;
  total: number;
  winner: boolean;
  /** Cards in zero-scoring groups (Least Count), outlined in the hand. */
  zeroIds?: Set<string>;
  /** Cards already in display order (zero groups first), so don't re-sort them. */
  ordered?: boolean;
}

/** Round summary: who won, everyone's score and hand, and the running totals across rounds. */
export function ResultModal({
  rules,
  state,
  players,
  totals,
  onAgain,
  againLabel = 'Next round',
  canAgain = true,
  onLobby,
  me = 'you',
  lobbyLabel = 'Lobby',
}: {
  rules: AnyRules;
  state: unknown;
  players: PlayerInfo[];
  totals: Record<PlayerId, number>;
  onAgain: () => void;
  onLobby: () => void;
  againLabel?: string;
  canAgain?: boolean;
  /** Whose view this is: their own cards always show. */
  me?: PlayerId;
  lobbyLabel?: string;
}) {
  const nameOf = (id: PlayerId) => players.find((p) => p.id === id)?.name ?? 'A player';
  let title: ReactNode;
  let subtitle: string;
  let rows: ResultRow[];
  let unit: string;
  let wildRank: number | null = null;

  if (rules instanceof PokerRules) {
    const s = state as PokerState;
    const r = s.result!;
    unit = 'chips';
    const main = r.pots[0];
    const potName = (i: number) => (i === 0 ? 'Main pot' : r.pots.length > 2 ? `Side pot ${i}` : 'Side pot');
    title = (
      <>
        <em>{main.winners.map(nameOf).join(' & ')}</em> {main.winners.includes(me) && main.winners.length === 1 ? 'win' : 'wins'} {r.pots.reduce((a, p) => a + (p.winners.join() === main.winners.join() ? p.amount : 0), 0)} chips
      </>
    );
    subtitle =
      r.how === 'fold'
        ? 'Everyone else folded.'
        : r.pots.map((p, i) => `${potName(i)} ${p.amount} → ${p.winners.map(nameOf).join(' & ')}${p.winners.length > 1 ? ' (split)' : ''}`).join(' · ');
    rows = s.seats.map((seat) => ({
      player: players.find((p) => p.id === seat.id)!,
      cards: seat.id in r.revealed || seat.id === me ? [...seat.hand, ...s.board] : null,
      ordered: true,
      zeroIds: new Set(r.best[seat.id]?.cards ?? []),
      note: r.best[seat.id]?.label ?? (seat.folded ? 'Folded' : 'Not shown'),
      score: r.scores[seat.id],
      total: seat.stack,
      winner: r.pots.some((p) => p.winners.includes(seat.id)),
    }));
  } else if (rules instanceof TeenPattiRules) {
    const s = state as TeenPattiState;
    const r = s.result!;
    unit = 'chips';
    // Only a show has someone who asked for it; build each line only when it applies.
    const how =
      r.how === 'show' && r.showRequestedBy
        ? `${nameOf(r.showRequestedBy)} called the show.`
        : r.how === 'pot-limit'
          ? 'The pot limit forced a showdown.'
          : 'Everyone else packed.';
    title = (
      <>
        <em>{r.winners.map(nameOf).join(' & ')}</em> {r.winners.includes(me) ? 'win' : 'wins'} {s.pot} chips
      </>
    );
    subtitle = how;
    rows = s.seats.map((seat) => ({
      player: players.find((p) => p.id === seat.id)!,
      cards: seat.id in r.revealed || seat.id === me ? seat.hand : null,
      note: seat.packed ? 'Packed' : seat.id in r.revealed ? CATEGORY_LABELS[evaluateThreeCard(seat.hand).category] : 'Not shown',
      score: r.scores[seat.id],
      total: totals[seat.id] ?? 0,
      winner: r.winners.includes(seat.id),
    }));
  } else {
    const s = state as DrawDiscardState;
    const r = s.result!;
    unit = 'pts';
    wildRank = s.wildRank;
    const best = Math.min(...Object.values(r.scores));
    const call = rules.id === 'rummy-13' ? 'declaration' : 'show';
    title = r.valid ? (
      <>
        <em>{nameOf(r.declaredBy)}</em> {r.declaredBy === me ? 'win' : 'wins'} the round!
      </>
    ) : (
      <>
        <em>{nameOf(r.declaredBy)}</em> made a wrong {call}
      </>
    );
    subtitle = r.valid ? 'Lowest points take the round.' : `A wrong ${call} carries the full penalty.`;
    rows = s.seats.map((seat) => ({
      player: players.find((p) => p.id === seat.id)!,
      cards: seat.hand,
      note: seat.id === r.declaredBy ? (r.valid ? `Called ${call}` : `Wrong ${call}`) : '',
      score: r.scores[seat.id],
      total: totals[seat.id] ?? 0,
      winner: r.scores[seat.id] === best,
    }));
    if (rules instanceof LeastCountRules) {
      // Round penalties hide the hands' real scores (after a wrong show the lowest hand is set to 0),
      // so show each hand's score and say exactly who was lower.
      const breakdowns = Object.fromEntries(s.seats.map((seat) => [seat.id, rules.scoreBreakdown(seat.hand, s.wildRank)]));
      const callerScore = breakdowns[r.declaredBy].score;
      const others = s.seats.filter((seat) => seat.id !== r.declaredBy);
      const lowest = Math.min(...others.map((seat) => breakdowns[seat.id].score));
      const who = (ids: PlayerId[]) => ids.map(nameOf).join(' & ');
      const lower = others.filter((seat) => breakdowns[seat.id].score < callerScore).map((seat) => seat.id);
      const tied = others.filter((seat) => breakdowns[seat.id].score === callerScore).map((seat) => seat.id);
      subtitle = !r.valid
        ? `${who(lower)} scored ${lowest}, lower than ${nameOf(r.declaredBy)}'s ${callerScore}.`
        : tied.length
          ? `${nameOf(r.declaredBy)} and ${who(tied)} both scored ${callerScore}; a tie goes to the caller.`
          : `${nameOf(r.declaredBy)} scored ${callerScore}; the next lowest hand was ${lowest}.`;
      rows = rows.map((row) => {
        const b = breakdowns[row.player.id];
        const zero = b.zeroGroups.map((g) => (g.kind === 'sequence' ? 'zero run' : 'zero set')).join(', ');
        const zeroIds = new Set(b.zeroGroups.flatMap((g) => g.cards.map((c) => c.id)));
        const cards = [...b.zeroGroups.flatMap((g) => (g.kind === 'sequence' ? sortRun(g.cards) : g.cards)), ...sortHand((row.cards ?? []).filter((c) => !zeroIds.has(c.id)))];
        return { ...row, cards, ordered: true, zeroIds, note: [`hand ${b.score}`, zero, row.note].filter(Boolean).join(' · ') };
      });
    }
  }

  return (
    <Modal label="Round result">
      <h2>{title}</h2>
      <p>{subtitle}</p>
      {rules instanceof LeastCountRules && <p className="results__legend">Green outline: zero-scoring run · Gold outline: wild joker (worth 0)</p>}
      <div className="results">
        {rows.map((row, i) => (
          <motion.div
            key={row.player.id}
            className="result-row"
            data-winner={row.winner}
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.15 + i * 0.08 }}
          >
            <Avatar name={row.player.name} hue={row.player.hue} />
            <div className="result-row__who">
              <strong>{row.player.name}</strong> {row.note && <span style={{ color: 'var(--ink-faint)' }}>· {row.note}</span>}
              <div className="result-row__cards">
                {row.cards ? (row.ordered ? row.cards : sortHand(row.cards)).map((c) => <PlayingCard key={c.id} card={c} size="mini" className={`${row.zeroIds?.has(c.id) ? 'pcard--zero' : ''} ${c.rank === wildRank ? 'pcard--wildring' : ''}`} />) : <span style={{ color: 'var(--ink-faint)' }}>Cards hidden</span>}
              </div>
            </div>
            <div className="result-row__score">
              {unit === 'chips' && row.score > 0 ? `+${row.score}` : row.score}
              <small>
                {rules instanceof PokerRules ? 'stack' : 'total'} {row.total} {unit}
              </small>
            </div>
          </motion.div>
        ))}
      </div>
      <div className="modal__actions">
        <GameButton label={lobbyLabel} tone="red" compact onClick={onLobby} />
        <GameButton label={canAgain ? againLabel : 'Host deals next'} tone="green" disabled={!canAgain} onClick={onAgain} />
      </div>
    </Modal>
  );
}

export function RulesSheet({ title, rules, onClose }: { title: string; rules: string[]; onClose: () => void }) {
  return (
    <Modal label={`${title} rules`}>
      <h2>
        How to play <em>{title}</em>
      </h2>
      <ul className="rules-list">
        {rules.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <div className="modal__actions">
        <GameButton label="Got it" tone="green" onClick={onClose} />
      </div>
    </Modal>
  );
}

export function ConfirmDialog({ title, body, confirmLabel, onConfirm, onCancel }: { title: string; body: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Modal small label={title}>
      <h2 style={{ fontSize: 38 }}>{title}</h2>
      <p>{body}</p>
      <div className="modal__actions">
        <GameButton label="Cancel" tone="green" compact onClick={onCancel} />
        <GameButton label={confirmLabel} tone="red" onClick={onConfirm} />
      </div>
    </Modal>
  );
}

/** Two decks hold identical cards (two 6S); list each distinct option once. */
function uniqueByLabel<T>(items: T[], label: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(label(item)) && seen.add(label(item)));
}

/** What the offline AI weighed on its last move. Off by default: it hints at the AI's hand. */
export function InsightPanel({
  rules,
  event,
  players,
  raised,
}: {
  rules: AnyRules;
  event?: TableEvent & { before?: unknown };
  players: PlayerInfo[];
  /** Sit above a wide action bar (Hold'em). */
  raised?: boolean;
}) {
  const decision = event?.decision;
  const name = event ? players.find((p) => p.id === event.playerId)?.name : undefined;
  return (
    <motion.aside className="insight" style={raised ? { bottom: 128 } : undefined} initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 30 }} aria-label="AI insight">
      <h3>AI insight</h3>
      {!decision || !event?.before ? (
        <p>Each AI move shows here: the options the offline brain weighed and the one it picked.</p>
      ) : (
        <>
          <p>
            {name} · {decision.tier === 'distilled' ? 'offline brain' : decision.tier}
          </p>
          {decision.candidates && decision.candidates.length > 0 ? (
            <ol>
              {uniqueByLabel(decision.candidates, (c) => describeMove(rules, event.before, c.move)).map((c, i) => (
                <li key={i} data-chosen={JSON.stringify(c.move) === JSON.stringify(decision.move)}>
                  <span>{describeMove(rules, event.before, c.move)}</span>
                  <b>{Number.isFinite(c.weight) ? c.weight.toFixed(1) : '—'}</b>
                  {c.note && <small>{c.note}</small>}
                </li>
              ))}
            </ol>
          ) : (
            <p>{decision.reasoning ?? 'Played the rule-based move.'}</p>
          )}
        </>
      )}
    </motion.aside>
  );
}
