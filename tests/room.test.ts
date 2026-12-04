import { Room } from '../server/Room';
import { ServerMessage } from '../ui/src/game/protocol';
import { DrawDiscardState } from '../src/core/DrawDiscard';

const FAST = { aiDelayMs: 1, absentGraceMs: 5 };

function client() {
  const inbox: ServerMessage[] = [];
  return { inbox, send: (m: ServerMessage) => inbox.push(m), last: <T extends ServerMessage['t']>(t: T) => [...inbox].reverse().find((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('multiplayer Room', () => {
  test('two players join, the host deals, each sees only their own hand', () => {
    const room = new Room('ABCD', 'rummy-13', 1, FAST);
    const a = client();
    const b = client();
    const host = room.join('Satya', a.send);
    const guest = room.join('Ravi', b.send);
    if (typeof host === 'string' || typeof guest === 'string') throw new Error('join failed');
    expect(room.hostId).toBe(host.id);
    expect(room.start(guest.id)).toMatch(/host/);
    expect(room.start(host.id)).toBeNull();

    const viewA = a.last('game')!.game!;
    expect(viewA.players.map((p) => p.name)).toEqual(['Satya', 'Ravi', 'Aarav']);
    const state = viewA.state as DrawDiscardState;
    const mine = state.seats.find((s) => s.id === host.id)!.hand;
    const theirs = state.seats.find((s) => s.id === guest.id)!.hand;
    expect(mine.every((c) => !c.id.startsWith('hidden'))).toBe(true);
    expect(theirs).toHaveLength(13);
    expect(theirs.every((c) => c.id.startsWith('hidden') && c.rank === 0)).toBe(true);
    expect(state.stock.every((c) => c.id.startsWith('hidden'))).toBe(true);
    room.dispose();
  });

  test('moves are checked against the right player and AI seats play themselves', async () => {
    const room = new Room('ABCD', 'least-count', 1, FAST);
    const a = client();
    const b = client();
    const p1 = room.join('A', a.send) as { id: string };
    const p2 = room.join('B', b.send) as { id: string };
    room.start(p1.id);
    const view = a.last('game')!.game!;
    const current = view.current!;
    const other = current === p1.id ? p2.id : p1.id;
    expect(room.move(other, { type: 'draw', source: 'stock' }).ok).toBe(false);
    expect(room.move(current, { type: 'draw', source: 'stock' }).ok).toBe(true);
    expect(room.move(current, { nonsense: true }).ok).toBe(false);
    room.dispose();

    // A table of one human and AI: the AI moves on its own after the human's turn.
    const solo = new Room('WXYZ', 'teen-patti', 2, FAST);
    const c = client();
    const me = solo.join('Solo', c.send) as { id: string };
    solo.start(me.id);
    for (let i = 0; i < 50 && c.last('game')!.game!.current !== me.id && !c.last('game')!.game!.over; i++) await wait(5);
    const g = c.last('game')!.game!;
    expect(g.over || g.current === me.id).toBe(true);
    solo.dispose();
  });

  test('a player who drops keeps their seat, and their turn is played for them', async () => {
    const room = new Room('ABCD', 'rummy-13', 0, FAST);
    const a = client();
    const b = client();
    const p1 = room.join('A', a.send) as { id: string; token: string };
    const p2 = room.join('B', b.send) as { id: string; token: string };
    room.start(p1.id);
    const first = a.last('game')!.game!.current!;
    room.disconnect(first);
    await wait(40);
    expect(a.last('game')!.game!.events.length + b.last('game')!.game!.events.length).toBeGreaterThan(0);

    // Coming back with the token returns the same seat.
    const again = client();
    const back = room.join('ignored', again.send, first === p1.id ? p1.token : p2.token);
    expect(typeof back !== 'string' && back.id).toBe(first);
    room.dispose();
  });

  test('host moves on when the host leaves; the table caps seats', () => {
    const room = new Room('ABCD', 'teen-patti', 5, FAST);
    const a = client();
    const p1 = room.join('A', a.send) as { id: string };
    expect(room.info().ai).toBe(5);
    const b = client();
    const p2 = room.join('B', b.send) as { id: string };
    expect(room.info().ai).toBe(4);
    room.leave(p1.id);
    expect(room.hostId).toBe(p2.id);
    expect(room.configure(p2.id, 'holdem', 9)).toBeNull();
    expect(room.info().ai).toBe(5);
    room.dispose();
  });

  test("Hold'em stacks carry over between hands", async () => {
    const room = new Room('ABCD', 'holdem', 0, FAST);
    const a = client();
    const b = client();
    const p1 = room.join('A', a.send) as { id: string };
    const p2 = room.join('B', b.send) as { id: string };
    room.start(p1.id);
    const current = a.last('game')!.game!.current!;
    expect(room.move(current, { type: 'fold' }).ok).toBe(true);
    const done = a.last('game')!.game!;
    expect(done.over).toBe(true);
    expect(room.next(p1.id)).toBeNull();
    const next = a.last('game')!.game!;
    const stacks = (next.state as { seats: { id: string; stack: number; total: number }[] }).seats.map((s) => s.stack + s.total);
    expect(stacks.reduce((x, y) => x + y)).toBe(2000);
    expect(stacks).not.toEqual([1000, 1000]);
    expect([p1.id, p2.id]).toContain(next.current);
    room.dispose();
  });

  test('chat reaches everyone, is cleaned and rate limited, and new joiners get the history', () => {
    const room = new Room('ABCD', 'rummy-13', 0, FAST);
    const a = client();
    const b = client();
    const p1 = room.join('A', a.send) as { id: string };
    const p2 = room.join('B', b.send) as { id: string };
    expect(b.last('chat')!.message.text).toBe('B joined');
    expect(room.chat(p1.id, '  hello\u0007 there\n ')).toBeNull();
    const got = b.last('chat')!.message;
    expect(got).toMatchObject({ from: p1.id, name: 'A', text: 'hello there' });
    expect(room.chat(p2.id, 'x'.repeat(500))).toBeNull();
    expect(a.last('chat')!.message.text).toHaveLength(200);
    expect(room.chat(p2.id, '   ')).toBeNull();
    for (let i = 0; i < 4; i++) room.chat(p1.id, `m${i}`);
    expect(room.chat(p1.id, 'too fast')).toMatch(/Slow down/);
    expect(room.chat('nobody', 'hi')).toMatch(/Join/);

    const c = client();
    room.join('C', c.send);
    const log = c.last('chatlog')!.messages;
    expect(log.map((m) => m.text)).toContain('hello there');
    room.leave(p2.id);
    expect(a.last('chat')!.message).toMatchObject({ from: null, text: 'B left' });
    room.dispose();
  });

  test('host settings reach the rules: closed joker and the 4 + 3 declaration rule', () => {
    const room = new Room('ABCD', 'rummy-13', 1, FAST);
    const a = client();
    const p1 = room.join('A', a.send) as { id: string };
    expect(room.configure(p1.id, 'rummy-13', 1, { closedJoker: true, declareRule: 'pure-4-3', turnSeconds: 7 })).toMatch(/turn times/);
    expect(room.configure(p1.id, 'rummy-13', 1, { closedJoker: true, declareRule: 'pure-4-3', turnSeconds: 15 })).toBeNull();
    expect(a.last('room')!.room.settings).toEqual({ closedJoker: true, declareRule: 'pure-4-3', turnSeconds: 15 });
    room.start(p1.id);
    const view = a.last('game')!.game!;
    expect(view.config.options).toEqual({ closedJoker: true, declareRule: 'pure-4-3' });
    const state = view.state as DrawDiscardState;
    expect(state.wildRank).toBeNull();
    expect(state.wildCard?.id).toMatch(/^hidden/);
    room.dispose();
  });

  test('when the turn clock runs out the whole turn is played automatically', async () => {
    jest.useFakeTimers();
    try {
      const room = new Room('ABCD', 'rummy-13', 0, FAST);
      const a = client();
      const b = client();
      const p1 = room.join('A', a.send) as { id: string };
      room.join('B', b.send);
      room.configure(p1.id, 'rummy-13', 0, { turnSeconds: 15 });
      room.start(p1.id);
      const first = a.last('game')!.game!;
      expect(first.turnEndsIn).toBeGreaterThan(14_000);
      await jest.advanceTimersByTimeAsync(14_000);
      expect(a.last('game')!.game!.events).toHaveLength(0);
      await jest.advanceTimersByTimeAsync(2_000);
      const after = a.last('game')!.game!;
      // Draw and discard both played; the next player has a fresh clock.
      expect(after.events.map((e) => e.kind)).toEqual([expect.stringMatching(/^draw/), 'discard']);
      expect(after.current).not.toBe(first.current);
      expect(after.turnEndsIn).toBeGreaterThan(14_000);
      expect(a.last('chat')!.message.text).toMatch(/ran out of time/);
      room.dispose();
    } finally {
      jest.useRealTimers();
    }
  });
});
