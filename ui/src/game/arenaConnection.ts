import { useEffect, useRef, useState } from 'react';
import { ArenaGame } from '@engine/arena/registry';
import { ArenaRequest, ArenaResponse, ArenaSnapshot } from '@engine/arena/protocol';

type Request = Extract<ArenaRequest, { type: 'create' | 'join' }>;

function tokenFor(code: string): string | undefined {
  try { return sessionStorage.getItem(`station:seat:${code}`) ?? undefined; } catch { return undefined; }
}

export function useArenaRoom(game: ArenaGame, request: Request | null) {
  const [snapshot, setSnapshot] = useState<ArenaSnapshot | null>(null);
  const [seat, setSeat] = useState<number | null>(null);
  const [status, setStatus] = useState<'connecting' | 'connected' | 'reconnecting' | 'closed'>('connecting');
  const [error, setError] = useState('');
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!request) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let stopped = false;
    let resume: Request = request.type === 'join' ? { ...request, token: tokenFor(request.code) } : request;

    const connect = () => {
      const url = new URL('/arena-ws', window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(url);
      socketRef.current = socket;
      let seated = false;
      socket.onopen = () => socket.send(JSON.stringify(resume));
      socket.onmessage = (event: MessageEvent<string>) => {
        if (stopped) return;
        const message: ArenaResponse = JSON.parse(event.data);
        if (message.type === 'error') {
          setError(message.message);
          if (!seated) {
            setStatus('closed');
            socket.onclose = null;
            socket.close();
          }
          return;
        }
        if (message.type === 'joined') {
          const { code } = message.snapshot;
          resume = { type: 'join', game, code, token: message.token };
          try { sessionStorage.setItem(`station:seat:${code}`, message.token); } catch { /* Reconnect can still use the in-memory token. */ }
          const link = new URL(window.location.href);
          link.searchParams.set('match', code);
          window.history.replaceState(null, '', link);
          setSeat(message.seat);
          setStatus('connected');
          seated = true;
          attempts = 0;
        }
        setError('');
        setSnapshot(message.snapshot);
      };

      socket.onclose = (event) => {
        if (stopped) return;
        if (event.code === 4001 || attempts >= 7 || resume.type === 'create') {
          setStatus('closed');
          setError(event.code === 4001 ? 'This seat is open in another tab.' : 'The room connection closed. Try opening the room again.');
          return;
        }
        setStatus('reconnecting');
        retry = setTimeout(connect, Math.min(600 * 2 ** attempts++, 6000));
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [game, request]);

  function send(message: ArenaRequest) {
    const socket = socketRef.current;
    if (status === 'connected' && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  return { snapshot, seat, status, error, send };
}
