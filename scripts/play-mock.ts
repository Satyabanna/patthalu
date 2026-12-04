/**
 * Play against the AI in the terminal.
 *
 *   npm run play                                   # menu, offline AI (no API calls)
 *   npm run play -- --variant rummy-13 --opponents 2
 *   npm run play -- --ai mock                      # full LLM pipeline with canned answers, free
 *   npm run play -- --ai live --timeout 5000       # real Claude; needs ANTHROPIC_API_KEY or `ant auth login`
 *   npm run play -- --fair                         # hide the AI's thinking (it hints at the AI's hand)
 */
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { AiDirector } from '../src/ai/AiDirector';
import { AnthropicMoveModel, LlmClient } from '../src/ai/LlmClient';
import { MockMoveModel } from '../src/ai/MockMoveModel';
import { setColorOutput } from '../src/cli/describe';
import { CliIO, playSession } from '../src/cli/PlaySession';
import { GameRules } from '../src/core/RulesInterface';
import { VariantId, VARIANTS } from '../src/variants';

const { values } = parseArgs({
  options: {
    variant: { type: 'string' },
    opponents: { type: 'string', default: '1' },
    ai: { type: 'string', default: 'offline' },
    model: { type: 'string' },
    timeout: { type: 'string', default: '3000' },
    seed: { type: 'string' },
    'hand-size': { type: 'string' },
    fair: { type: 'boolean', default: false },
  },
});

const MENU: { id: VariantId; label: string }[] = [
  { id: 'least-count', label: 'Least Count' },
  { id: 'rummy-13', label: '13-Card Rummy' },
  { id: 'teen-patti', label: '3-Card (Teen Patti)' },
];

async function main() {
  setColorOutput(Boolean(process.stdout.isTTY) && !process.env.NO_COLOR);
  const rl = createInterface({ input: process.stdin, terminal: process.stdin.isTTY });
  // Read through the line iterator, which buffers; rl.question() drops lines piped in ahead of it.
  const lines = rl[Symbol.asyncIterator]();
  const io: CliIO = {
    print: (line = '') => console.log(line),
    ask: async (prompt) => {
      process.stdout.write(prompt);
      const next = await lines.next();
      if (!process.stdin.isTTY && !next.done) console.log(next.value);
      return next.done ? null : next.value;
    },
  };

  try {
    const variant = (values.variant as VariantId | undefined) ?? (await pickVariant(io));
    if (!variant) return;
    if (!(variant in VARIANTS)) throw new Error(`Unknown variant ${variant}; choose ${Object.keys(VARIANTS).join(', ')}`);
    const handSize = values['hand-size'] ? { handSize: Number(values['hand-size']) } : {};
    const rules = VARIANTS[variant](handSize) as GameRules<unknown, unknown>;

    let llm: LlmClient | undefined;
    if (values.ai === 'live') {
      if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
        io.print('Note: no ANTHROPIC_API_KEY set; this works only if you have run `ant auth login`. Otherwise the AI falls back offline.');
      }
      llm = new LlmClient(new AnthropicMoveModel({ model: values.model }));
    } else if (values.ai === 'mock') {
      llm = new LlmClient(new MockMoveModel({ choose: (req) => Math.floor(Math.random() * req.moveCount), delayMs: 300 }));
    } else if (values.ai !== 'offline') {
      throw new Error(`--ai must be offline, mock or live (got ${values.ai})`);
    }

    const director = new AiDirector(rules, {
      llm,
      timeoutMs: Number(values.timeout),
      logger: { warn: (message: string) => io.print(`    ${message}`) },
    });
    const seed = values.seed ? Number(values.seed) : Math.floor(Math.random() * 1e9);
    await playSession(io, { rules, director, opponents: Number(values.opponents), seed, showThinking: !values.fair });
  } finally {
    rl.close();
  }
}

async function pickVariant(io: CliIO): Promise<VariantId | null> {
  io.print('Pick a game:');
  MENU.forEach((v, i) => io.print(`  ${i + 1}. ${v.label}`));
  io.print('  (Poker is not built yet)');
  for (;;) {
    const answer = await io.ask('> ');
    if (answer === null) return null;
    const choice = MENU[Number(answer.trim()) - 1];
    if (choice) return choice.id;
    io.print(`Type 1-${MENU.length}.`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
