import { AiDirector } from '../src/ai/AiDirector';
import { GameEngine } from '../src/core/Engine';
import { PlayerId, ValidationResult } from '../src/core/RulesInterface';
import { VARIANTS } from '../src/variants';
import { PokerState } from '../src/variants/Poker';
import { ChatMessage, DEFAULT_ROOM_SETTINGS, GameView, ROOM_LIMITS, RoomInfo, RoomSettings, ServerMessage, TURN_SECONDS_CHOICES } from '../ui/src/game/protocol';
import {
  aiPlayer,
  AnyRules,
  createGame,
  describeEvent,
  GameConfig,
  nextPokerSession,
  PlayerInfo,
  POKER_STARTING_STACK,
  PokerSession,
  redactState,
  TableEvent,
  VARIANT_INFO,
  VariantId,
} from '../ui/src/game/session';

const HUMAN_HUES = [45, 200, 140, 320, 265, 10];

export interface RoomTimings {
  /** Pause before each AI move so people can follow the table. */
  aiDelayMs: number;
  /** How long the table waits for a disconnected player before playing their turn for them. */
  absentGraceMs: number;
}

export const DEFAULT_TIMINGS: RoomTimings = { aiDelayMs: 900, absentGraceMs: 20_000 };

interface Member {
  id: PlayerId;
  name: string;
  hue: number;
  token: string;
  /** Null while disconnected. */
  send: ((msg: ServerMessage) => void) | null;
  /** Left on purpose: dropped from the next round. */
  left: boolean;
  /** When their recent chat messages were sent, for the rate limit. */
  chatTimes: number[];
}

interface Round {
  config: GameConfig;
  rules: AnyRules;
  engine: GameEngine<unknown, unknown>;
  director: AiDirector<unknown, unknown>;
  players: PlayerInfo[];
  events: TableEvent[];
}

/**
 * One table: its members, the game in progress and the AI seats. The server owns the engine;
 * players send moves and get back only what they may see.
 */
export class Room {
  readonly members: Member[] = [];
  hostId: PlayerId = '';
  variant: VariantId;
  ai: number;
  private round: Round | null = null;
  private roundNo = 0;
  private totals: Record<PlayerId, number> = {};
  private poker: PokerSession | undefined;
  /** Hold'em seating, so the button keeps moving round the same table. */
  private seatOrder: PlayerId[] = [];
  private nextMemberNo = 1;
  private nextEventKey = 1;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private chatLog: ChatMessage[] = [];
  settings: RoomSettings = { ...DEFAULT_ROOM_SETTINGS };
  /** The running turn clock: which turn it belongs to and when it runs out. */
  private clock: { key: string; endsAt: number; timedOut: boolean } | null = null;
  private nextChatId = 1;
  lastActive = Date.now();

  constructor(
    readonly code: string,
    variant: VariantId,
    ai: number,
    private readonly timings: RoomTimings = DEFAULT_TIMINGS,
    private readonly newToken: () => string = () => Math.random().toString(36).slice(2),
  ) {
    this.variant = variant;
    this.ai = ai;
  }

  get playing(): boolean {
    return this.round !== null;
  }

  get connectedCount(): number {
    return this.members.filter((m) => m.send && !m.left).length;
  }

  info(): RoomInfo {
    return {
      code: this.code,
      hostId: this.hostId,
      variant: this.variant,
      ai: this.ai,
      settings: this.settings,
      members: this.members.filter((m) => !m.left).map((m) => ({ id: m.id, name: m.name, hue: m.hue, connected: m.send !== null })),
      phase: this.round ? 'playing' : 'waiting',
    };
  }

  /** Adds a player, or reconnects one who still holds their token. */
  join(name: string, send: (msg: ServerMessage) => void, token?: string): Member | string {
    this.lastActive = Date.now();
    const back = token ? this.members.find((m) => m.token === token && !m.left) : undefined;
    if (back) {
      back.send = send;
      send({ t: 'joined', you: back.id, token: back.token, room: this.info() });
      send({ t: 'chatlog', messages: this.chatLog });
      this.broadcast();
      return back;
    }
    const active = this.members.filter((m) => !m.left);
    if (active.length >= VARIANT_INFO[this.variant].players[1]) return 'This table is full.';
    const clean = name.trim().slice(0, 16) || `Player ${this.nextMemberNo}`;
    const unique = active.some((m) => m.name.toLowerCase() === clean.toLowerCase()) ? `${clean} ${this.nextMemberNo}` : clean;
    const member: Member = {
      id: `p${this.nextMemberNo++}`,
      name: unique,
      hue: HUMAN_HUES.find((h) => !active.some((m) => m.hue === h)) ?? 45,
      token: this.newToken(),
      send,
      left: false,
      chatTimes: [],
    };
    this.members.push(member);
    if (!this.hostId || !this.members.some((m) => m.id === this.hostId && !m.left)) this.hostId = member.id;
    this.fitAi();
    send({ t: 'joined', you: member.id, token: member.token, room: this.info() });
    send({ t: 'chatlog', messages: this.chatLog });
    if (this.members.length > 1) this.notice(`${member.name} joined`);
    this.broadcast();
    return member;
  }

  /** The connection dropped: keep the seat so they can come back. */
  disconnect(id: PlayerId): void {
    const m = this.find(id);
    if (!m) return;
    m.send = null;
    this.lastActive = Date.now();
    this.handOverHost();
    this.broadcast();
    this.schedule();
  }

  /** Left on purpose: their seat plays itself until the round ends, then goes. */
  leave(id: PlayerId): void {
    const m = this.find(id);
    if (!m) return;
    m.left = true;
    m.send = null;
    this.notice(`${m.name} left`);
    this.handOverHost();
    if (!this.round) this.fitAi();
    this.broadcast();
    this.schedule();
  }

  /** A chat line from a member, sent to everyone in the room. */
  chat(by: PlayerId, text: unknown): string | null {
    const m = this.find(by);
    if (!m || m.left) return 'Join the table first.';
    // Printable text only, one line, capped.
    const clean = String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, ROOM_LIMITS.chatLength);
    if (!clean) return null;
    const now = Date.now();
    m.chatTimes = m.chatTimes.filter((t) => now - t < ROOM_LIMITS.chatWindowMs);
    if (m.chatTimes.length >= ROOM_LIMITS.chatBurst) return 'Slow down a little.';
    m.chatTimes.push(now);
    this.lastActive = now;
    this.post({ id: this.nextChatId++, from: m.id, name: m.name, hue: m.hue, text: clean, at: now });
    return null;
  }

  configure(by: PlayerId, variant: VariantId, ai: number, settings: Partial<RoomSettings> = {}): string | null {
    if (by !== this.hostId) return 'Only the host can change the game.';
    if (this.round) return 'Go back to the room first.';
    if (!(variant in VARIANTS)) return 'Unknown game.';
    const next = { ...this.settings };
    if (typeof settings.closedJoker === 'boolean') next.closedJoker = settings.closedJoker;
    if (settings.declareRule === 'classic' || settings.declareRule === 'pure-4-3') next.declareRule = settings.declareRule;
    if (settings.turnSeconds !== undefined) {
      if (!TURN_SECONDS_CHOICES.includes(Number(settings.turnSeconds))) return 'Pick one of the listed turn times.';
      next.turnSeconds = Number(settings.turnSeconds);
    }
    this.settings = next;
    if (variant !== this.variant) {
      this.totals = {};
      this.poker = undefined;
    }
    this.variant = variant;
    this.ai = Math.max(0, Math.floor(Number(ai) || 0));
    this.fitAi();
    this.broadcast();
    return null;
  }

  start(by: PlayerId): string | null {
    if (by !== this.hostId) return 'Only the host can deal.';
    if (this.round && !this.round.engine.isGameOver()) return 'A round is already being played.';
    // Players who left are gone for good.
    for (let i = this.members.length - 1; i >= 0; i--) if (this.members[i].left) this.members.splice(i, 1);
    this.fitAi();
    const humans = this.members.slice(0, VARIANT_INFO[this.variant].players[1]);
    if (humans.length + this.ai < 2) return 'Add an AI player or wait for a friend to join.';

    const seats: PlayerInfo[] = [
      ...humans.map((m) => ({ id: m.id, name: m.name, hue: m.hue, isHuman: true })),
      ...Array.from({ length: this.ai }, (_, i) => aiPlayer(i, humans.map((m) => m.name))),
    ];
    if (this.variant === 'holdem') this.preparePoker(seats);
    const { closedJoker, declareRule } = this.settings;
    const config: GameConfig = {
      variant: this.variant,
      opponents: seats.length - 1,
      seed: Math.floor(Math.random() * 2 ** 31),
      seats,
      poker: this.poker,
      options: { closedJoker, declareRule },
    };
    const game = createGame(config);
    this.round = { ...game, events: [] };
    this.roundNo++;
    this.clock = null;
    this.updateClock();
    this.broadcast();
    this.schedule();
    return null;
  }

  move(by: PlayerId, move: unknown): ValidationResult {
    const round = this.round;
    if (!round) return { ok: false, reason: 'No round is being played.' };
    if (!round.players.some((p) => p.id === by)) return { ok: false, reason: 'You are watching this round.' };
    if (this.busy) return { ok: false, reason: 'One moment, the table is still playing the last move.' };
    this.lastActive = Date.now();
    const before = round.engine.getState();
    let result: ValidationResult;
    try {
      result = round.engine.submit(by, move);
    } catch {
      result = { ok: false, reason: 'That move could not be read.' };
    }
    if (result.ok) {
      this.record(by, before, move);
      this.afterMove();
    }
    return result;
  }

  /** Host deals the next round once everyone has seen the results. */
  next(by: PlayerId): string | null {
    if (!this.round?.engine.isGameOver()) return 'The round is still going.';
    return this.start(by);
  }

  /** Host, between rounds: back to the waiting room so the game or seats can change. */
  backToRoom(by: PlayerId): string | null {
    if (by !== this.hostId) return 'Only the host can do that.';
    if (this.round && !this.round.engine.isGameOver()) return 'The round is still going.';
    this.round = null;
    for (let i = this.members.length - 1; i >= 0; i--) if (this.members[i].left) this.members.splice(i, 1);
    this.fitAi();
    this.broadcast();
    return null;
  }

  /** What one member sees right now. */
  view(id: PlayerId): GameView | null {
    const round = this.round;
    if (!round) return null;
    const { engine, rules } = round;
    const over = engine.isGameOver();
    const state = engine.getState();
    return {
      round: this.roundNo,
      config: round.config,
      players: round.players,
      state: redactState(rules, state, id),
      events: round.events,
      current: engine.currentPlayer(),
      over,
      scores: over ? engine.scores() : null,
      totals: this.totals,
      turnEndsIn: this.clock && !over ? Math.max(0, this.clock.endsAt - Date.now()) : null,
      turnSeconds: this.settings.turnSeconds,
    };
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private notice(text: string): void {
    this.post({ id: this.nextChatId++, from: null, name: '', hue: 0, text, at: Date.now() });
  }

  private post(message: ChatMessage): void {
    this.chatLog = [...this.chatLog, message].slice(-ROOM_LIMITS.chatHistory);
    for (const member of this.members) member.send?.({ t: 'chat', message });
  }

  private find(id: PlayerId): Member | undefined {
    return this.members.find((m) => m.id === id);
  }

  private handOverHost(): void {
    const host = this.find(this.hostId);
    if (host && host.send && !host.left) return;
    const next = this.members.find((m) => m.send && !m.left);
    if (next) this.hostId = next.id;
  }

  /** Never more seats than the game allows. */
  private fitAi(): void {
    const humans = this.members.filter((m) => !m.left).length;
    const [, max] = VARIANT_INFO[this.variant].players;
    this.ai = Math.max(0, Math.min(this.ai, max - humans));
  }

  private preparePoker(seats: PlayerInfo[]): void {
    const ids = seats.map((s) => s.id);
    const alive = (session: PokerSession) => ids.filter((id) => (session.stacks[id] ?? POKER_STARTING_STACK) > 0);
    // A new session when the table changed, or when one player has every chip.
    if (!this.poker || ids.join() !== this.seatOrder.join() || alive(this.poker).length < 2) {
      if (this.poker && alive(this.poker).length < 2) this.totals = {};
      this.poker = { stacks: Object.fromEntries(ids.map((id) => [id, this.poker?.stacks[id] ?? POKER_STARTING_STACK])), button: ids[0] };
      if (alive(this.poker).length < 2) this.poker = { stacks: {}, button: ids[0] };
      this.seatOrder = ids;
    }
  }

  private record(playerId: PlayerId, before: unknown, move: unknown): void {
    const round = this.round!;
    const event: TableEvent = { ...describeEvent(round.rules, before, playerId, move), key: this.nextEventKey++ };
    round.events = [...round.events.slice(-40), event];
  }

  /** Identifies one player's turn: a Rummy draw and discard share it, each betting action is its own. */
  private turnKey(): string | null {
    const engine = this.round?.engine;
    const current = engine?.currentPlayer();
    if (!engine || !current || engine.isGameOver()) return null;
    const played = (engine.getState() as { turnsPlayed?: number }).turnsPlayed;
    return `${current}:${typeof played === 'number' ? `t${played}` : `m${engine.history.length}`}`;
  }

  /** Starts a fresh clock when a human's turn begins (turn limit on); AI seats are never timed. */
  private updateClock(): void {
    const key = this.turnKey();
    const current = this.round?.engine.currentPlayer();
    const human = this.round?.players.find((p) => p.id === current)?.isHuman;
    if (!key || !human || this.settings.turnSeconds <= 0) {
      this.clock = null;
      return;
    }
    if (this.clock?.key !== key) this.clock = { key, endsAt: Date.now() + this.settings.turnSeconds * 1000, timedOut: false };
  }

  private afterMove(): void {
    const round = this.round!;
    this.updateClock();
    if (round.engine.isGameOver()) {
      const scores = round.engine.scores();
      for (const [id, s] of Object.entries(scores)) this.totals[id] = (this.totals[id] ?? 0) + s;
      if (round.config.variant === 'holdem') {
        const final = round.engine.getState() as PokerState;
        this.poker = nextPokerSession(this.poker, this.seatOrder, scores, final.seats[final.button].id);
      }
    }
    this.broadcast();
    this.schedule();
  }

  /** Plays AI seats, and seats whose player has gone, on a timer. */
  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const round = this.round;
    if (!round || round.engine.isGameOver() || this.busy) return;
    const current = round.engine.currentPlayer();
    if (!current) return;
    const seat = round.players.find((p) => p.id === current)!;
    const member = this.find(current);
    const absent = seat.isHuman && (!member || !member.send || member.left);
    let delay = Infinity;
    if (!seat.isHuman) delay = this.timings.aiDelayMs;
    else if (absent) delay = member?.left || !member ? this.timings.aiDelayMs : this.timings.absentGraceMs;
    // The turn clock plays the move when it runs out, absent or not.
    if (seat.isHuman && this.clock) delay = Math.min(delay, this.clock.endsAt - Date.now());
    if (delay === Infinity) return;
    this.timer = setTimeout(() => void this.autoPlay(round, current), Math.max(0, delay));
  }

  private async autoPlay(round: Round, player: PlayerId): Promise<void> {
    this.timer = null;
    if (this.round !== round || round.engine.currentPlayer() !== player || round.engine.isGameOver()) return;
    const outOfTime = this.clock !== null && Date.now() >= this.clock.endsAt;
    if (outOfTime && this.clock && !this.clock.timedOut) {
      this.clock.timedOut = true;
      const name = round.players.find((p) => p.id === player)?.name ?? player;
      this.notice(`${name} ran out of time; the turn was played automatically`);
    }
    this.busy = true;
    try {
      const before = round.engine.getState();
      const decision = await round.director.playTurn(round.engine);
      if (this.round !== round) return;
      this.record(player, before, decision.move);
    } finally {
      this.busy = false;
    }
    this.afterMove();
  }

  private broadcast(): void {
    const room = this.info();
    for (const m of this.members) {
      if (!m.send) continue;
      m.send({ t: 'room', room });
      m.send({ t: 'game', game: this.view(m.id) });
    }
  }
}
