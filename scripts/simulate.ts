/**
 * Plays offline matches (no API calls) between the distilled AI and the basic rule-based bot.
 *
 *   npm run simulate -- --variant least-count --games 1000 --players 4
 *   npm run simulate -- --variant rummy-13 --games 100
 *
 * Seats alternate distilled / basic (or are all distilled with --all-distilled). Fails loudly if any move is ever rejected by the engine.
 */
import { parseArgs } from 'node:util';
import { AiDirector } from '../src/ai/AiDirector';
import { GameEngine } from '../src/core/Engine';
import { GameRules } from '../src/core/RulesInterface';
import { VariantId, VARIANTS } from '../src/variants';

const { values } = parseArgs({
  options: {
    variant: { type: 'string', default: 'least-count' },
    games: { type: 'string', default: '200' },
    players: { type: 'string', default: '2' },
    seed: { type: 'string', default: '1' },
    'max-turns': { type: 'string', default: '400' },
    /** Every seat uses the distilled AI, as in the web UI. */
    'all-distilled': { type: 'boolean', default: false },
  },
});

const variant = values.variant as VariantId;
if (!(variant in VARIANTS)) throw new Error(`Unknown variant ${variant}; choose ${Object.keys(VARIANTS).join(', ')}`);
const rules = VARIANTS[variant]() as GameRules<unknown, unknown>;
const games = Number(values.games);
const players = Array.from({ length: Number(values.players) }, (_, i) => (i % 2 === 0 || values['all-distilled'] ? `distilled${i}` : `basic${i}`));
const maxMoves = Number(values['max-turns']) * 2;

async function main() {
  const director = new AiDirector(rules, { mode: 'offline', seed: Number(values.seed) });
  const tally = { distilled: { wins: 0, points: 0, seats: 0 }, basic: { wins: 0, points: 0, seats: 0 } };
  let unfinished = 0;
  let moves = 0;
  const started = Date.now();

  for (let g = 0; g < games; g++) {
    const engine = new GameEngine(rules, players, Number(values.seed) * 100_003 + g);
    while (!engine.isGameOver() && engine.history.length < maxMoves) {
      const player = engine.currentPlayer()!;
      const move = player.startsWith('distilled')
        ? (await director.getNextMove(engine.getState(), player)).move
        : rules.fallbackMove(engine.getState(), player);
      const result = engine.submit(player, move);
      if (!result.ok) throw new Error(`Game ${g}: ${player} made an illegal move ${JSON.stringify(move)}: ${result.reason}`);
    }
    moves += engine.history.length;
    if (!engine.isGameOver()) {
      unfinished++;
      continue;
    }
    const scores = engine.scores();
    const best = (rules.scoring === 'lower-wins' ? Math.min : Math.max)(...Object.values(scores));
    const winners = players.filter((p) => scores[p] === best);
    for (const p of players) {
      const bot = p.startsWith('distilled') ? tally.distilled : tally.basic;
      bot.seats++;
      bot.points += scores[p];
      if (winners.includes(p)) bot.wins += 1 / winners.length;
    }
  }

  const finished = games - unfinished;
  console.log(`${rules.name}: ${games} games, ${players.length} players, ${moves} moves, ${((Date.now() - started) / 1000).toFixed(1)}s`);
  console.log(`unfinished (hit ${values['max-turns']} turns): ${unfinished}; illegal moves: 0`);
  for (const [name, bot] of Object.entries(tally)) {
    if (bot.seats === 0) continue;
    const seatsPerGame = bot.seats / Math.max(1, finished);
    console.log(
      `${name.padEnd(9)} win share ${((bot.wins / Math.max(1, finished) / seatsPerGame) * 100).toFixed(1)}% per seat, ` +
        `avg ${(bot.points / bot.seats).toFixed(1)} ${rules.scoring === 'lower-wins' ? 'pts (lower is better)' : 'chips'}`,
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
