import { randomBytes, randomInt } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { applyArena, arenaOutcome, ArenaState, arenaTurn, startArena } from '../src/arena/games';
import { ArenaResponse, ArenaSnapshot } from '../src/arena/protocol';
import { ArenaGame, isArenaGame, supportsMultipleSeats } from '../src/arena/registry';

interface Seat { token: string; socket: WebSocket }
interface Match {
  code: string;
  game: ArenaGame;
  seats: number;
  players: Seat[];
  state: ArenaState | null;
  revision: number;
  rematch: Set<number>;
  touched: number;
}

const MAX_MATCHES = 200;
const IDLE_MS = 30 * 60_000;

function send(socket: WebSocket, message: ArenaResponse) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function snapshot(match: Match): ArenaSnapshot {
  return {
    code: match.code, seats: match.seats, state: match.state, revision: match.revision,
    connected: match.players.map((seat) => seat.socket.readyState === WebSocket.OPEN),
    rematch: [...match.rematch],
  };
}

function publish(match: Match) {
  const message = { type: 'state', snapshot: snapshot(match) } as const;
  match.players.forEach((seat) => send(seat.socket, message));
}

export function attachArena(server: WebSocketServer) {
  const matches = new Map<string, Match>();
  const responsive = new WeakSet<WebSocket>();
  server.on('connection', (socket) => {
    let match: Match | undefined;
    let seatIndex: number | undefined;
    const fail = (message: string) => send(socket, { type: 'error', message });
    responsive.add(socket);
    socket.on('error', () => socket.terminate());
    socket.on('pong', () => responsive.add(socket));

    const seat = (room: Match, index: number, token = randomBytes(24).toString('hex')) => {
      const previous = room.players[index]?.socket;
      if (previous && previous !== socket) previous.close(4001, 'Seat opened elsewhere');
      room.players[index] = { token, socket };
      room.touched = Date.now();
      match = room;
      seatIndex = index;
      if (!room.state && room.players.length === room.seats) {
        room.state = startArena(room.game, room.seats);
        room.revision++;
      }
      send(socket, { type: 'joined', seat: index, token, snapshot: snapshot(room) });
      publish(room);
    };

    socket.on('message', (raw) => {
      let input: unknown;
      try { input = JSON.parse(String(raw)); } catch { return fail('Invalid message.'); }
      if (!input || typeof input !== 'object' || !('type' in input)) return fail('Invalid message.');
      if (seatIndex === undefined || !match) {
        if (!('game' in input) || typeof input.game !== 'string' || !isArenaGame(input.game)) return fail('Unknown game.');
        const game = input.game;
        if (input.type === 'create') {
          if (matches.size >= MAX_MATCHES) return fail('All rooms are busy. Try again shortly.');
          const requested = 'seats' in input ? input.seats : 2;
          const seats = supportsMultipleSeats(game) && (requested === 3 || requested === 4) ? requested : 2;
          let code: string;
          do { code = randomBytes(4).toString('hex'); } while (matches.has(code));
          const room: Match = { code, game, seats, players: [], state: null, revision: 0, rematch: new Set(), touched: Date.now() };
          matches.set(code, room);
          return seat(room, 0);
        }
        if (input.type !== 'join' || !('code' in input) || typeof input.code !== 'string') return fail('Join or create a room first.');
        const room = matches.get(input.code.toLowerCase());
        if (!room || room.game !== game) return fail('This room has expired or belongs to another game.');
        if ('token' in input && typeof input.token === 'string') {
          const index = room.players.findIndex((player) => player.token === input.token);
          if (index >= 0) return seat(room, index, input.token);
        }
        if (room.players.length >= room.seats) return fail('This room is full.');
        return seat(room, room.players.length);
      }

      if (match.players[seatIndex]?.socket !== socket) return socket.close(4001, 'Seat opened elsewhere');
      if (!match.state || !('revision' in input) || input.revision !== match.revision) return publish(match);
      if (match.players.some((player) => player.socket.readyState !== WebSocket.OPEN)) {
        return fail('Wait for everyone to reconnect.');
      }
      if (input.type === 'rematch' && arenaOutcome(match.state) !== null) {
        match.rematch.add(seatIndex);
        if (match.rematch.size === match.seats) {
          match.state = startArena(match.game, match.seats);
          match.rematch.clear();
          match.revision++;
        }
      } else if (input.type === 'move' && 'action' in input && arenaTurn(match.state) === seatIndex) {
        const next = applyArena(match.state, input.action, () => randomInt(6) / 6);
        if (!next) return fail('That move is not legal.');
        match.state = next;
        match.revision++;
      } else {
        return fail('Wait for your turn.');
      }
      match.touched = Date.now();
      publish(match);
    });

    socket.on('close', () => {
      if (match && seatIndex !== undefined && match.players[seatIndex]?.socket === socket) {
        match.touched = Date.now();
        publish(match);
      }
    });
  });
  const sweep = setInterval(() => {
    for (const socket of server.clients) {
      if (!responsive.has(socket)) socket.terminate();
      else { responsive.delete(socket); socket.ping(); }
    }
    for (const [code, match] of matches) {
      if (Date.now() - match.touched > IDLE_MS && match.players.every((seat) => seat.socket.readyState !== WebSocket.OPEN)) matches.delete(code);
    }
  }, 30_000);
  sweep.unref();
  server.once('close', () => clearInterval(sweep));
}
