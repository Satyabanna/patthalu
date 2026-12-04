import { GameRules, PlayerId } from './RulesInterface';

/** The table from one player's seat, ready to hand to a UI or an LLM prompt. */
export interface TableJson<M> {
  variant: { id: string; name: string; scoring: GameRules<unknown, M>['scoring'] };
  playerId: PlayerId;
  isYourTurn: boolean;
  table: Record<string, unknown>;
  /** Only populated on the player's own turn. */
  legalMoves: M[];
}

export function toTableJson<S, M>(rules: GameRules<S, M>, state: S, playerId: PlayerId): TableJson<M> {
  const isYourTurn = rules.currentPlayer(state) === playerId;
  return {
    variant: { id: rules.id, name: rules.name, scoring: rules.scoring },
    playerId,
    isYourTurn,
    table: rules.playerView(state, playerId),
    legalMoves: isYourTurn ? rules.legalMoves(state, playerId) : [],
  };
}

export function toTableJsonString<S, M>(rules: GameRules<S, M>, state: S, playerId: PlayerId): string {
  return JSON.stringify(toTableJson(rules, state, playerId), null, 2);
}
