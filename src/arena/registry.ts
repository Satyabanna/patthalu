const ARENA_GAMES = ['chess', 'ludo', 'four-in-a-row', 'reversi', 'tic-tac-toe', 'checkers', 'snakes-and-ladders', 'dots-and-boxes', 'navakankari', 'tigers-and-goats'] as const;
export type ArenaGame = (typeof ARENA_GAMES)[number];

export function isArenaGame(value: string): value is ArenaGame {
  return ARENA_GAMES.some((game) => game === value);
}

export function supportsMultipleSeats(game: ArenaGame): boolean {
  return game === 'ludo' || game === 'snakes-and-ladders';
}
