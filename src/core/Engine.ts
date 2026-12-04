import { Rng } from './Rng';
import { GameRules, PlayerId, ValidationResult } from './RulesInterface';
import { TableJson, toTableJson } from './StateTranslator';

export interface MoveRecord<M> {
  readonly seq: number;
  readonly playerId: PlayerId;
  readonly move: M;
}

/**
 * Drives one game: owns the state, the RNG and the move log, and delegates every rule
 * decision to the variant's GameRules.
 */
export class GameEngine<S, M> {
  private state: S;
  private readonly rng: Rng;
  private readonly log: MoveRecord<M>[] = [];

  constructor(
    readonly rules: GameRules<S, M>,
    readonly playerIds: readonly PlayerId[],
    seed: number = Date.now(),
  ) {
    if (new Set(playerIds).size !== playerIds.length) throw new Error('Player ids must be unique');
    if (playerIds.length < rules.minPlayers || playerIds.length > rules.maxPlayers) {
      throw new Error(`${rules.name} needs ${rules.minPlayers}-${rules.maxPlayers} players, got ${playerIds.length}`);
    }
    this.rng = new Rng(seed);
    this.state = rules.setup(playerIds, this.rng);
  }

  /** A copy of the full, unredacted state. */
  getState(): S {
    return structuredClone(this.state);
  }

  get history(): readonly MoveRecord<M>[] {
    return this.log;
  }

  currentPlayer(): PlayerId | null {
    return this.rules.currentPlayer(this.state);
  }

  isGameOver(): boolean {
    return this.rules.isGameOver(this.state);
  }

  scores(): Record<PlayerId, number> {
    return this.rules.calculateScore(this.state);
  }

  validate(playerId: PlayerId, move: M): ValidationResult {
    return this.rules.isValidMove(this.state, playerId, move);
  }

  /** Applies the move if it is valid; otherwise leaves the game untouched and returns the reason. */
  submit(playerId: PlayerId, move: M): ValidationResult {
    const result = this.validate(playerId, move);
    if (result.ok) {
      this.state = this.rules.applyMove(this.state, playerId, move, this.rng);
      this.log.push({ seq: this.log.length, playerId, move: structuredClone(move) });
    }
    return result;
  }

  viewFor(playerId: PlayerId): TableJson<M> {
    return toTableJson(this.rules, this.state, playerId);
  }
}
