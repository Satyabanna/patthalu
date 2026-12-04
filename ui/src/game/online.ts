import { PlayerId, ValidationResult } from '@engine/core/RulesInterface';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChatMessage, ClientMessage, GameView, RoomInfo, ServerMessage } from './protocol';
import { createRules } from './session';
import { TableSource } from './useGame';

export type OnlineStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** Where your seat token for a room lives, so a refresh puts you back in your seat. Per tab, so two tabs are two players. */
const tokenKey = (code: string) => `patthalu:token:${code}`;

export const hasSeat = (code: string) => sessionStorage.getItem(tokenKey(code)) !== null;

export function socketUrl(): string {
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws`;
}

/**
 * One connection to the multiplayer server. `first` is sent once the socket opens (create or
 * join). If the connection drops it reconnects and rejoins with the saved token.
 */
export function useOnline(first: ClientMessage) {
  const [status, setStatus] = useState<OnlineStatus>('connecting');
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [me, setMe] = useState<PlayerId | null>(null);
  const [game, setGame] = useState<GameView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const ws = useRef<WebSocket | null>(null);
  const pending = useRef(new Map<number, (r: ValidationResult) => void>());
  const nextId = useRef(1);
  const codeRef = useRef<string | null>(first.t === 'join' ? first.code.toUpperCase() : null);
  const closedByUs = useRef(false);
  const firstRef = useRef(first);

  useEffect(() => {
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    const connect = () => {
      const socket = new WebSocket(socketUrl());
      ws.current = socket;
      socket.onopen = () => {
        attempts = 0;
        setStatus('open');
        const code = codeRef.current;
        const token = code ? sessionStorage.getItem(tokenKey(code)) ?? undefined : undefined;
        const f = firstRef.current;
        // After the first join, every reconnect is a rejoin with the token.
        const msg: ClientMessage = code ? { t: 'join', code, name: f.t === 'create' || f.t === 'join' ? f.name : '', token } : f;
        socket.send(JSON.stringify(msg));
      };
      socket.onmessage = (e) => {
        const msg = JSON.parse(String(e.data)) as ServerMessage;
        switch (msg.t) {
          case 'joined':
            codeRef.current = msg.room.code;
            sessionStorage.setItem(tokenKey(msg.room.code), msg.token);
            setMe(msg.you);
            // Keep the code in the address bar so a refresh rejoins the same seat.
            window.history.replaceState(null, '', `${window.location.pathname}?room=${msg.room.code}`);
            setRoom(msg.room);
            setError(null);
            break;
          case 'room':
            setRoom(msg.room);
            break;
          case 'game':
            setGame(msg.game && { ...msg.game, receivedAt: Date.now() });
            break;
          case 'result':
            pending.current.get(msg.id)?.(msg.ok ? { ok: true } : { ok: false, reason: msg.reason ?? 'Not allowed.' });
            pending.current.delete(msg.id);
            break;
          case 'chat':
            setChat((list) => [...list.slice(-99), msg.message]);
            break;
          case 'chatlog':
            setChat(msg.messages);
            break;
          case 'error':
            setError(msg.message);
            break;
        }
      };
      socket.onclose = () => {
        for (const resolve of pending.current.values()) resolve({ ok: false, reason: 'Connection lost.' });
        pending.current.clear();
        if (closedByUs.current) return setStatus('closed');
        // Never got into a room (bad code, full table): stop here.
        if (!codeRef.current && attempts > 0) return setStatus('closed');
        setStatus('reconnecting');
        attempts++;
        retry = setTimeout(connect, Math.min(8000, 500 * 2 ** attempts));
      };
    };
    connect();
    return () => {
      closedByUs.current = true;
      clearTimeout(retry);
      ws.current?.close();
    };
  }, []);

  const send = useCallback((msg: ClientMessage) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(msg));
  }, []);

  const play = useCallback(
    (move: unknown) =>
      new Promise<ValidationResult>((resolve) => {
        if (ws.current?.readyState !== WebSocket.OPEN) return resolve({ ok: false, reason: 'Reconnecting… try again in a moment.' });
        const id = nextId.current++;
        pending.current.set(id, resolve);
        send({ t: 'move', id, move });
      }),
    [send],
  );

  const leave = useCallback(() => {
    send({ t: 'leave' });
    if (codeRef.current) sessionStorage.removeItem(tokenKey(codeRef.current));
    closedByUs.current = true;
    ws.current?.close();
  }, [send]);

  return { status, room, me, game, error, chat, clearError: () => setError(null), send, play, leave };
}

/** Turns the server's view of a round into what the table component reads. */
export function useOnlineTable(game: GameView | null, me: PlayerId | null, play: TableSource['play']): TableSource | null {
  const round = game?.round;
  const built = useMemo(() => (game ? createRules(game.config) : null), [round]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!game || !built || !me || !game.players.some((p) => p.id === me)) return null;
  // Your own seat reads "You", like the offline table.
  const players = game.players.map((p) => (p.id === me ? { ...p, name: 'You' } : p));
  return {
    rules: built.rules,
    players,
    me,
    state: game.state,
    events: game.events,
    current: game.current,
    over: game.over,
    scores: game.scores,
    play,
    online: true,
    turnClock: game.turnEndsIn === null ? null : { endsAt: (game.receivedAt ?? Date.now()) + game.turnEndsIn, total: game.turnSeconds * 1000 },
  };
}
