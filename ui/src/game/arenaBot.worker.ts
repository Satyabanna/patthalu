import { ArenaState } from '@engine/arena/games';
import { BotChoice, chooseArenaMove, Difficulty } from '@engine/arena/bots';

type Input = { state: ArenaState; difficulty: Difficulty };
export type ArenaBotResponse = { choice: BotChoice | null } | { error: string };
const worker = self as unknown as {
  onmessage: (event: MessageEvent<Input>) => void;
  postMessage: (message: ArenaBotResponse) => void;
};

worker.onmessage = ({ data }) => {
  try {
    worker.postMessage({ choice: chooseArenaMove(data.state, data.difficulty) });
  } catch {
    worker.postMessage({ error: 'AI could not finish this turn. Try again.' });
  }
};
