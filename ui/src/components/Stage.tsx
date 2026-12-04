import { ReactNode, useEffect, useState } from 'react';

export const STAGE_W = 1600;
export const STAGE_H = 1000;

/** Lays the game out on a fixed 1600x1000 canvas and scales it to fit the window, like a console game. */
export function Stage({ children }: { children: ReactNode }) {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return (
    <div className="viewport">
      <div className="stage" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
        <div className="room">{children}</div>
      </div>
      <div className="rotate-hint">Turn your phone sideways for the full table.</div>
    </div>
  );
}
