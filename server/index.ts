import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { VARIANTS } from '../src/variants';
import { ClientMessage, ROOM_LIMITS, ServerMessage } from '../ui/src/game/protocol';
import { VariantId } from '../ui/src/game/session';
import { Room } from './Room';
import { attachArena } from './Arena';

/**
 * Multiplayer server: serves the built web app (dist-ui/) and runs the tables over a WebSocket
 * at /ws. Everything is on one port, so a single tunnel (`ngrok http 8080`) is enough.
 */

const PORT = Number(process.env.PORT ?? 8080);
const STATIC_DIR = resolve(__dirname, '..', 'dist-ui');
/** A room with nobody connected is closed after this long. */
const IDLE_ROOM_MS = 30 * 60_000;
const MAX_ROOMS = 200;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
};

const rooms = new Map<string, Room>();

function newCode(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    const code = Array.from(randomBytes(4), (b) => letters[b % letters.length]).join('');
    if (!rooms.has(code)) return code;
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  if (!existsSync(join(STATIC_DIR, 'index.html'))) {
    res.writeHead(503, { 'content-type': 'text/plain' });
    res.end('The web app is not built yet. Run: npm run ui:build');
    return;
  }
  // Only files inside dist-ui; anything else gets the app (it reads ?room= itself).
  let file = normalize(join(STATIC_DIR, decodeURIComponent(url.pathname)));
  if (!file.startsWith(STATIC_DIR + sep) || !existsSync(file) || !statSync(file).isFile()) file = join(STATIC_DIR, 'index.html');
  const type = MIME[extname(file)] ?? 'application/octet-stream';
  const cache = file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, { 'content-type': type, 'cache-control': cache, 'x-content-type-options': 'nosniff' });
  createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ noServer: true, maxPayload: ROOM_LIMITS.maxMessageBytes });
const arena = new WebSocketServer({ noServer: true, maxPayload: 4096 });
attachArena(arena);
server.on('upgrade', (request, socket, head) => {
  const path = request.url?.split('?')[0];
  const target = path === '/ws' ? wss : path === '/arena-ws' ? arena : null;
  if (!target) return socket.destroy();
  target.handleUpgrade(request, socket, head, (client) => target.emit('connection', client, request));
});

wss.on('connection', (ws: WebSocket & { alive?: boolean }) => {
  let room: Room | null = null;
  let me: string | null = null;
  let ownsSeat: (() => boolean) | undefined;
  ws.alive = true;
  ws.on('pong', () => (ws.alive = true));

  const send = (msg: ServerMessage) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  const fail = (message: string) => send({ t: 'error', message });
  const isVariant = (v: unknown): v is VariantId => typeof v === 'string' && Object.prototype.hasOwnProperty.call(VARIANTS, v);

  ws.on('message', (data) => {
    if (ownsSeat && !ownsSeat()) return ws.close();
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return fail('Bad message.');
    }
    if (!msg || typeof msg !== 'object') return fail('Bad message.');

    switch (msg.t) {
      case 'create': {
        if (room) return fail('You are already at a table.');
        if (!isVariant(msg.variant)) return fail('Unknown game.');
        if (rooms.size >= MAX_ROOMS) return fail('The server is full. Try again later.');
        const code = newCode();
        room = new Room(code, msg.variant, Number(msg.ai) || 0, undefined, () => randomBytes(16).toString('hex'));
        rooms.set(code, room);
        const joined = room.join(String(msg.name ?? ''), send);
        if (typeof joined === 'string') return fail(joined);
        me = joined.id;
        ownsSeat = () => joined.send === send;
        console.log(`room ${code} created (${msg.variant})`);
        return;
      }
      case 'join': {
        if (room) return fail('You are already at a table.');
        const target = rooms.get(String(msg.code ?? '').trim().toUpperCase());
        if (!target) return fail('No table with that code. Check it with your host.');
        const joined = target.join(String(msg.name ?? ''), send, typeof msg.token === 'string' ? msg.token : undefined);
        if (typeof joined === 'string') return fail(joined);
        room = target;
        me = joined.id;
        ownsSeat = () => joined.send === send;
        return;
      }
      default:
        break;
    }

    if (!room || !me) return fail('Join a table first.');
    switch (msg.t) {
      case 'configure': {
        if (!isVariant(msg.variant)) return fail('Unknown game.');
        const error = room.configure(me, msg.variant, Number(msg.ai), msg.settings && typeof msg.settings === 'object' ? msg.settings : {});
        if (error) fail(error);
        return;
      }
      case 'start':
      case 'next': {
        const error = msg.t === 'start' ? room.start(me) : room.next(me);
        if (error) fail(error);
        return;
      }
      case 'move': {
        const result = room.move(me, msg.move);
        send({ t: 'result', id: Number(msg.id) || 0, ok: result.ok, reason: result.ok ? undefined : result.reason });
        return;
      }
      case 'chat': {
        const error = room.chat(me, msg.text);
        if (error) fail(error);
        return;
      }
      case 'lobby': {
        const error = room.backToRoom(me);
        if (error) fail(error);
        return;
      }
      case 'leave': {
        room.leave(me);
        room = null;
        me = null;
        ownsSeat = undefined;
        return;
      }
      default:
        return fail('Unknown message.');
    }
  });

  ws.on('close', () => {
    if (room && me && ownsSeat?.()) room.disconnect(me);
  });
});

// Drop connections that stopped answering (closed laptop, lost Wi-Fi) and close idle rooms.
setInterval(() => {
  for (const client of wss.clients as Set<WebSocket & { alive?: boolean }>) {
    if (client.alive === false) {
      client.terminate();
      continue;
    }
    client.alive = false;
    client.ping();
  }
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.connectedCount === 0 && now - room.lastActive > IDLE_ROOM_MS) {
      room.dispose();
      rooms.delete(code);
      console.log(`room ${code} closed (idle)`);
    }
  }
}, 30_000);

server.listen(PORT, () => {
  console.log(`Patthalu multiplayer server on http://localhost:${PORT}`);
  console.log(`Share it with: ngrok http ${PORT}   (then send friends the https://… link ngrok prints)`);
});
