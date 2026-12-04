import { ReactNode, useEffect, useState } from 'react';
import { ButtonTone } from '../game/actions';
import type { TurnClock } from '../game/useGame';

export function Avatar({ name, hue, small, turn, badge, clock }: { name: string; hue: number; small?: boolean; turn?: boolean; badge?: ReactNode; clock?: TurnClock | null }) {
  return (
    <div
      className={`avatar ${small ? 'avatar--small' : ''}`}
      style={{ background: `radial-gradient(circle at 35% 28%, hsl(${hue} 90% 72%), hsl(${hue} 78% 48%) 55%, hsl(${hue} 70% 28%))` }}
      aria-hidden
    >
      {turn && !clock && <span className="avatar__ring" />}
      {clock && <TurnTimer clock={clock} />}
      {name.slice(0, 1)}
      {badge !== undefined && <span className="avatar__badge">{badge}</span>}
    </div>
  );
}

/** A ring round the avatar that drains as the turn runs out, with the seconds left; red for the last ten. */
function TurnTimer({ clock }: { clock: TurnClock }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, clock.endsAt - now);
  const fraction = clock.total > 0 ? left / clock.total : 0;
  const seconds = Math.ceil(left / 1000);
  const r = 46;
  const length = 2 * Math.PI * r;
  return (
    <>
      <svg className="turn-timer" viewBox="0 0 100 100" data-urgent={seconds <= 10}>
        <circle className="turn-timer__track" cx="50" cy="50" r={r} />
        <circle className="turn-timer__bar" cx="50" cy="50" r={r} strokeDasharray={length} strokeDashoffset={length * (1 - fraction)} />
      </svg>
      <span className="turn-timer__secs" data-urgent={seconds <= 10}>
        {seconds}
      </span>
    </>
  );
}

export function GameButton({
  label,
  sub,
  tone,
  disabled,
  compact,
  className = '',
  onClick,
}: {
  label: string;
  sub?: string;
  tone: ButtonTone;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <button type="button" className={`gbtn ${compact ? 'gbtn--compact' : ''} ${className}`} data-tone={tone} disabled={disabled} onClick={onClick}>
      {label}
      {sub && <small>{sub}</small>}
    </button>
  );
}

export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" className="toggle" aria-pressed={on} onClick={() => onChange(!on)}>
      <span className="toggle__track" />
      {label}
    </button>
  );
}

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const Icon = {
  exit: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
      <path d="M10 8l-4 4 4 4M6 12h10" />
    </svg>
  ),
  help: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.2-2.5 3.9" />
      <path d="M12 17.2h.01" />
    </svg>
  ),
  bank: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <path d="M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />
    </svg>
  ),
  trophy: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <path d="M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8" />
    </svg>
  ),
  cards: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <rect x="8" y="3" width="11" height="16" rx="2" transform="rotate(12 13.5 11)" />
      <rect x="4" y="5" width="11" height="16" rx="2" />
    </svg>
  ),
  chip: () => (
    <svg viewBox="0 0 24 24" {...stroke}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
    </svg>
  ),
};
