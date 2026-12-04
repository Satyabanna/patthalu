import { PlayerId } from '@engine/core/RulesInterface';
import { GameConfig, PlayerInfo, TableEvent, VariantId } from './session';

/** Messages between the browser and the multiplayer server (server/), sent as JSON over a WebSocket. */

/** Table rules the host picks in the room. */
export interface RoomSettings {
  /** Least Count and Rummy: the wild joker starts face down. */
  closedJoker: boolean;
  /** Rummy: classic (2 sequences, one pure) or two pure sequences of 4 + 3 cards. */
  declareRule: 'classic' | 'pure-4-3';
  /** Seconds per turn; 0 = no limit. When it runs out the turn is played automatically. */
  turnSeconds: number;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = { closedJoker: false, declareRule: 'classic', turnSeconds: 30 };
export const TURN_SECONDS_CHOICES = [0, 15, 30, 45, 60, 90];

export type ClientMessage =
  | { t: 'create'; name: string; variant: VariantId; ai: number }
  | { t: 'join'; code: string; name: string; token?: string }
  | { t: 'configure'; variant: VariantId; ai: number; settings?: Partial<RoomSettings> }
  | { t: 'start' }
  | { t: 'move'; id: number; move: unknown }
  | { t: 'next' }
  /** Host, after a round: everyone back to the waiting room (to change the game or seats). */
  | { t: 'lobby' }
  | { t: 'chat'; text: string }
  | { t: 'leave' };

export interface RoomMember {
  id: PlayerId;
  name: string;
  hue: number;
  connected: boolean;
}

export interface RoomInfo {
  code: string;
  hostId: PlayerId;
  variant: VariantId;
  /** AI seats added to fill the table. */
  ai: number;
  settings: RoomSettings;
  members: RoomMember[];
  phase: 'waiting' | 'playing';
}

/** One player's view of the current round. Cards they may not see arrive blanked (see redactState). */
export interface GameView {
  round: number;
  /** Rebuild the rules on the client with createRules(config). */
  config: GameConfig;
  players: PlayerInfo[];
  state: unknown;
  events: TableEvent[];
  current: PlayerId | null;
  over: boolean;
  scores: Record<PlayerId, number> | null;
  totals: Record<PlayerId, number>;
  /** Milliseconds left on the current player's turn clock when this was sent; null if untimed. */
  turnEndsIn: number | null;
  turnSeconds: number;
  /** Set by the client on arrival, to turn turnEndsIn into a local deadline. */
  receivedAt?: number;
}

export interface ChatMessage {
  id: number;
  /** Null for table notices ("Ravi joined"). */
  from: PlayerId | null;
  name: string;
  hue: number;
  text: string;
  at: number;
}

export type ServerMessage =
  | { t: 'chat'; message: ChatMessage }
  /** Recent messages, sent when you (re)join. */
  | { t: 'chatlog'; messages: ChatMessage[] }
  | { t: 'joined'; you: PlayerId; token: string; room: RoomInfo }
  | { t: 'room'; room: RoomInfo }
  | { t: 'game'; game: GameView | null }
  | { t: 'result'; id: number; ok: boolean; reason?: string }
  | { t: 'error'; message: string };

export const ROOM_LIMITS = { nameLength: 16, maxMessageBytes: 8 * 1024, chatLength: 200, chatHistory: 60, chatBurst: 5, chatWindowMs: 5000 };
