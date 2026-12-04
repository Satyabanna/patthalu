import { AiDecision, AiDirector } from '../ai/AiDirector';
import { GameEngine } from '../core/Engine';
import { GameRules, PlayerId } from '../core/RulesInterface';
import { afterHumanMove, describeAiMove, describeMove, describeResult, describeTable, moveAliases, normaliseInput, shortcutHelp } from './describe';

/** Terminal I/O, injected so tests can script a game. `ask` resolves to null when input ends. */
export interface CliIO {
  print(line?: string): void;
  ask(prompt: string): Promise<string | null>;
}

type AnyRules = GameRules<unknown, unknown>;

export interface PlaySessionOptions {
  rules: AnyRules;
  director: AiDirector<unknown, unknown>;
  humanId?: PlayerId;
  opponents: number;
  seed: number;
  /** Print the AI's reasoning and weighed moves. They hint at its hand, so turn off for a fair game. */
  showThinking?: boolean;
}

export interface PlayResult {
  quit: boolean;
  scores: Record<PlayerId, number> | null;
}

/** One game of you against AI seats. Prints each AI's tier and reasoning so you can follow its thinking. */
export async function playSession(io: CliIO, options: PlaySessionOptions): Promise<PlayResult> {
  const { rules, director, seed } = options;
  const human = options.humanId ?? 'you';
  const players = [human, ...Array.from({ length: options.opponents }, (_, i) => `ai${i + 1}`)];
  const engine = new GameEngine(rules, players, seed);

  io.print(`\n=== ${rules.name}: ${players.join(' vs ')} (seed ${seed}) ===`);
  io.print(`AI mode: ${director.mode}${director.mode === 'online' ? `, ${director.timeoutMs} ms timeout` : ''}`);

  while (!engine.isGameOver()) {
    const player = engine.currentPlayer()!;
    if (player === human) {
      if (await humanTurn(io, engine, human)) {
        io.print('Game abandoned.');
        return { quit: true, scores: null };
      }
    } else {
      const before = engine.getState();
      printAiTurn(io, rules, before, player, await director.playTurn(engine), options.showThinking ?? true);
    }
  }

  io.print('');
  for (const line of describeResult(rules, engine.getState())) io.print(line);
  return { quit: false, scores: engine.scores() };
}

/** Returns true if the player quit. */
async function humanTurn(io: CliIO, engine: GameEngine<unknown, unknown>, human: PlayerId): Promise<boolean> {
  const { rules } = engine;
  const state = engine.getState();
  const moves = rules.legalMoves(state, human);
  io.print('');
  io.print('--- Your turn ---');
  for (const line of describeTable(rules, state, human)) io.print(line);
  moves.forEach((m, i) => io.print(`  ${String(i + 1).padStart(2)}. ${describeMove(rules, state, m)}`));

  for (;;) {
    const answer = await io.ask('Your move (number or shortcut, "h" for help, "q" to quit): ');
    if (answer === null || ['q', 'quit', 'exit'].includes(answer.trim().toLowerCase())) return true;
    const text = normaliseInput(answer);
    if (text === 'h' || text === 'help') {
      io.print(shortcutHelp(rules));
      continue;
    }
    const index = /^\d+$/.test(text) ? Number(text) - 1 : moves.findIndex((m) => moveAliases(rules, state, m).includes(text));
    const move = moves[index];
    if (move === undefined) {
      io.print(`"${answer.trim()}" isn't one of your moves; try again.`);
      continue;
    }
    const result = engine.submit(human, move);
    if (!result.ok) {
      io.print(`Rejected: ${result.reason}`);
      continue;
    }
    for (const line of afterHumanMove(rules, engine.getState(), human, move)) io.print(line);
    return false;
  }
}

function printAiTurn(io: CliIO, rules: AnyRules, before: unknown, player: PlayerId, decision: AiDecision<unknown>, showThinking: boolean): void {
  const label = { llm: 'Claude', distilled: 'offline brain', 'safety-net': 'safety net' }[decision.tier];
  io.print('');
  io.print(`${player} [${label}]: ${describeAiMove(rules, before, decision.move)}`);
  for (const reason of decision.fallbackReasons) io.print(`    (fell back: ${reason})`);
  if (!showThinking) return;
  if (decision.reasoning) io.print(`    thinking: ${decision.reasoning}`);
  if (decision.candidates && decision.candidates.length > 1) {
    io.print('    weighed:');
    decision.candidates.forEach((c, i) => {
      const note = c.note ? `, ${c.note}` : '';
      io.print(`      ${i + 1}. ${describeMove(rules, before, c.move)} (weight ${c.weight.toFixed(1)}${note})`);
    });
  }
}
