import { ArenaAction, ArenaState } from './games';
import { ArenaGame } from './registry';

export type ArenaRequest =
  | { type: 'create'; game: ArenaGame; seats: number }
  | { type: 'join'; code: string; game: ArenaGame; token?: string }
  | { type: 'move'; revision: number; action: ArenaAction }
  | { type: 'rematch'; revision: number };

export interface ArenaSnapshot {
  code: string;
  seats: number;
  connected: boolean[];
  state: ArenaState | null;
  revision: number;
  rematch: number[];
}

export type ArenaResponse =
  | { type: 'joined'; seat: number; token: string; snapshot: ArenaSnapshot }
  | { type: 'state'; snapshot: ArenaSnapshot }
  | { type: 'error'; message: string };
