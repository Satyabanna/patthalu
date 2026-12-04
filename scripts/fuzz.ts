/**
 * Recursive random sandbox: fuzzes the rules and the offline AI, no API calls.
 *
 *   npm run fuzz                                   # every variant, default budget
 *   npm run fuzz -- --variant rummy-13 --roots 50 --depth 5 --max-nodes 5000
 *   npm run fuzz -- --replay fuzz-failures.json    # reproduce the first saved failure
 *
 * Any violations are written to fuzz-failures.json and the process exits non-zero.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { GameRules } from '../src/core/RulesInterface';
import { DEFAULT_FUZZ_OPTIONS, fuzz, replay, Violation } from '../src/sandbox/Fuzzer';
import { VariantId, VARIANTS } from '../src/variants';

const d = DEFAULT_FUZZ_OPTIONS;
const { values } = parseArgs({
  options: {
    variant: { type: 'string', default: 'all' },
    seed: { type: 'string', default: String(d.seed) },
    roots: { type: 'string', default: String(d.roots) },
    depth: { type: 'string', default: String(d.depth) },
    branching: { type: 'string', default: String(d.branching) },
    'max-prefix': { type: 'string', default: String(d.maxPrefix) },
    'max-nodes': { type: 'string', default: String(d.maxNodes) },
    players: { type: 'string', default: String(d.players) },
    junk: { type: 'string', default: String(d.junkPerNode) },
    'no-ai': { type: 'boolean', default: false },
    replay: { type: 'string' },
  },
});

type Saved = Violation & { variant: VariantId };
const rulesFor = (id: VariantId) => VARIANTS[id]() as GameRules<unknown, unknown>;

if (values.replay) {
  const [first] = JSON.parse(readFileSync(values.replay, 'utf8')) as Saved[];
  if (!first) throw new Error('No failures in file');
  console.log(`Replaying ${first.variant} [${first.check}] ${first.message}`);
  console.log(`root seed ${first.rootSeed}, ${first.path.length} moves`);
  const state = replay(rulesFor(first.variant), first);
  console.log(JSON.stringify(state, null, 2));
} else {
  const ids = values.variant === 'all' ? (Object.keys(VARIANTS) as VariantId[]) : [values.variant as VariantId];
  const failures: Saved[] = [];
  for (const id of ids) {
    if (!(id in VARIANTS)) throw new Error(`Unknown variant ${id}`);
    const started = Date.now();
    const report = fuzz(rulesFor(id), {
      seed: Number(values.seed),
      roots: Number(values.roots),
      depth: Number(values.depth),
      branching: Number(values.branching),
      maxPrefix: Number(values['max-prefix']),
      maxNodes: Number(values['max-nodes']),
      players: Number(values.players),
      junkPerNode: Number(values.junk),
      checkAi: !values['no-ai'],
    });
    console.log(
      `${id}: ${report.nodes} nodes, ${report.movesApplied} moves, ${report.terminalNodes} finished games, ` +
        `${report.junkTried} junk moves (${report.junkAccepted} accepted as legal), ` +
        `${report.violations.length} violations, ${((Date.now() - started) / 1000).toFixed(1)}s`,
    );
    for (const v of report.violations.slice(0, 10)) console.log(`  [${v.check}] ${v.message} (seed ${v.rootSeed}, ${v.path.length} moves)`);
    failures.push(...report.violations.map((v) => ({ ...v, variant: id })));
  }
  if (failures.length) {
    writeFileSync('fuzz-failures.json', JSON.stringify(failures, null, 2));
    console.log('Saved to fuzz-failures.json; reproduce with: npm run fuzz -- --replay fuzz-failures.json');
    process.exit(1);
  }
}
