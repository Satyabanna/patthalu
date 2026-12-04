import { PlayerId, ValidationResult } from '@engine/core/RulesInterface';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnyRules, createGame, describeEvent, GameConfig, HUMAN, PlayerInfo, TableEvent } from './session';

/** Everything a table needs, whether the game runs here (offline AI) or on a server (online). */
export interface TableSource {
  rules: AnyRules;
  players: PlayerInfo[];
  /** The player sitting at the bottom of the screen. */
  me: PlayerId;
  /** The game state as `me` may see it. */
  state: unknown;
  events: TableEvent[];
  current: PlayerId | null;
  over: boolean;
  /** Round scores, once the round is over. */
  scores: Record<PlayerId, number> | null;
  play: (move: unknown) => ValidationResult | Promise<ValidationResult>;
  online?: boolean;
  /** The current player's turn clock (local time), if turns are timed. */
  turnClock?: TurnClock | null;
}

export interface TurnClock {
  endsAt: number;
  total: number;
}

/** Pause before each AI move so you can follow the table. */
const AI_DELAY_MS = 900;

/**
 * Owns one game: the engine, the offline AI and a log of public table events. AI seats play
 * themselves on a timer; the human plays through `play`.
 */
export function useGame(config: GameConfig): TableSource {
  const game = useMemo(() => createGame(config), [config]);
  const [state, setState] = useState(() => game.engine.getState());
  const [events, setEvents] = useState<TableEvent[]>([]);
  const nextKey = useRef(1);

  useEffect(() => {
    setState(game.engine.getState());
    setEvents([]);
  }, [game]);

  const record = useCallback(
    (playerId: PlayerId, before: unknown, move: unknown, decision?: TableEvent['decision']) => {
      const event = { ...describeEvent(game.rules, before, playerId, move), key: nextKey.current++, decision, before: decision ? before : undefined };
      setEvents((list) => [...list.slice(-40), event]);
    },
    [game],
  );

  // AI turns.
  useEffect(() => {
    const player = game.engine.currentPlayer();
    if (game.engine.isGameOver() || !player || player === HUMAN) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const before = game.engine.getState();
      const decision = await game.director.playTurn(game.engine);
      if (cancelled) return;
      record(player, before, decision.move, decision);
      setState(game.engine.getState());
    }, AI_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [game, state, record]);

  const play = useCallback(
    (move: unknown): ValidationResult => {
      const before = game.engine.getState();
      const result = game.engine.submit(HUMAN, move);
      if (result.ok) {
        record(HUMAN, before, move);
        setState(game.engine.getState());
      }
      return result;
    },
    [game, record],
  );

  const over = game.engine.isGameOver();
  return {
    rules: game.rules,
    players: game.players,
    me: HUMAN,
    state,
    events,
    play,
    current: game.engine.currentPlayer(),
    over,
    scores: over ? game.engine.scores() : null,
  };
}
