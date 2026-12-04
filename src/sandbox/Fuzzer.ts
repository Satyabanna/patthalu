import { DistilledEngine } from '../ai/DistilledEngine';
import { RISKY_MOVE_TYPES } from '../ai/gameHeuristics';
import { Rng } from '../core/Rng';
import { GameRules, PlayerId } from '../core/RulesInterface';
import { toTableJson } from '../core/StateTranslator';

/**
 * Recursive random sandbox. From each random deal it plays a random-length prefix of random
 * legal moves, then branches into `branching` random moves per node down to `depth`, checking
 * invariants at every node and throwing junk moves at the validator. Every violation carries
 * the root seed and move path, so `replay()` reproduces it exactly.
 */

export interface FuzzOptions {
  seed: number;
  /** Random deals to start from. */
  roots: number;
  /** Branching depth below each root. */
  depth: number;
  /** Random legal moves explored per node. */
  branching: number;
  /** Up to this many random moves are played before branching starts, to reach mid and late game. */
  maxPrefix: number;
  /** Stop after this many checked nodes in total. */
  maxNodes: number;
  players: number;
  /** Junk / mutated moves thrown at the validator per node. */
  junkPerNode: number;
  /** Also check that the distilled AI always proposes a legal move (slower for Rummy). */
  checkAi: boolean;
}

export const DEFAULT_FUZZ_OPTIONS: FuzzOptions = {
  seed: 1,
  roots: 20,
  depth: 4,
  branching: 2,
  maxPrefix: 200,
  maxNodes: 2000,
  players: 3,
  junkPerNode: 6,
  checkAi: true,
};

export interface Violation {
  check: string;
  message: string;
  rootSeed: number;
  players: PlayerId[];
  /** Moves from the deal to the failing node (or the failing move, last). */
  path: unknown[];
}

export interface FuzzReport {
  nodes: number;
  movesApplied: number;
  terminalNodes: number;
  junkTried: number;
  /** Junk moves the validator accepted; each was checked to equal a listed legal move. */
  junkAccepted: number;
  violations: Violation[];
}

export function fuzz<S, M>(rules: GameRules<S, M>, overrides: Partial<FuzzOptions> = {}): FuzzReport {
  const options = { ...DEFAULT_FUZZ_OPTIONS, ...overrides };
  const report: FuzzReport = { nodes: 0, movesApplied: 0, terminalNodes: 0, junkTried: 0, junkAccepted: 0, violations: [] };
  const players = Array.from({ length: options.players }, (_, i) => `p${i + 1}`);
  const seen = new Set<string>();
  const fail = (check: string, message: string, rootSeed: number, path: unknown[]) => {
    const key = `${check}:${message}`;
    if (seen.has(key)) return; // report each distinct failure once
    seen.add(key);
    report.violations.push({ check, message, rootSeed, players, path: structuredClone(path) });
  };

  for (let r = 0; r < options.roots && report.nodes < options.maxNodes; r++) {
    const rootSeed = mix(options.seed, r);
    const rng = new Rng(rootSeed);
    const ai = new DistilledEngine(new Rng(rootSeed ^ 0x5bd1e995));
    let state: S;
    try {
      state = rules.setup(players, new Rng(rootSeed));
    } catch (error) {
      fail('setup', message(error), rootSeed, []);
      continue;
    }
    const baseline = cardIds(rules, state);
    const path: unknown[] = [];

    const step = (from: S, move: M, at: unknown[]): S | null => {
      const player = rules.currentPlayer(from)!;
      const before = structuredClone(from);
      try {
        const next = rules.applyMove(from, player, move, rngFor(rootSeed, at.length, move));
        report.movesApplied++;
        if (!sameData(from, before)) fail('no-mutation', 'applyMove changed its input state', rootSeed, [...at, move]);
        return next;
      } catch (error) {
        fail('crash', `applyMove threw: ${message(error)}`, rootSeed, [...at, move]);
        return null;
      }
    };

    // Round-ending moves are legal on many turns (a Rummy declare on every discard), so random
    // play would end almost every game early. The prefix avoids them; branching adds one per node.
    const risky = RISKY_MOVE_TYPES[rules.id] ?? Object.values(RISKY_MOVE_TYPES).flat();
    const isRisky = (m: M) => risky.includes((m as { type?: string }).type ?? '');

    const prefix = rng.int(options.maxPrefix + 1);
    for (let i = 0; i < prefix && !rules.isGameOver(state); i++) {
      const legal = safe(() => rules.legalMoves(state, rules.currentPlayer(state)!), []);
      const calm = legal.filter((m) => !isRisky(m));
      const choices = calm.length ? calm : legal;
      if (choices.length === 0) break;
      // Half the prefix is guided play, so hands evolve the way real games do (e.g. totals fall).
      const guided = rng.next() < 0.5 ? safe(() => rules.fallbackMove(state, rules.currentPlayer(state)!), null) : null;
      const move = choices.find((m) => guided !== null && canonical(m) === canonical(guided)) ?? choices[rng.int(choices.length)];
      const next = step(state, move, path);
      if (!next) break;
      state = next;
      path.push(move);
    }

    const explore = (node: S, at: unknown[], depthLeft: number) => {
      if (report.nodes >= options.maxNodes) return;
      report.nodes++;
      checkNode(rules, node, players, baseline, options, rng, ai, report, (check, msg) => fail(check, msg, rootSeed, at));
      if (rules.isGameOver(node)) {
        report.terminalNodes++;
        return;
      }
      if (depthLeft === 0) return;
      const legal = safe(() => rules.legalMoves(node, rules.currentPlayer(node)!), []);
      const enders = legal.filter(isRisky);
      const branches = sample(
        legal.filter((m) => !isRisky(m)),
        options.branching,
        rng,
      );
      if (enders.length) branches.push(enders[rng.int(enders.length)]);
      for (const move of branches) {
        const next = step(node, move, at);
        if (next) explore(next, [...at, move], depthLeft - 1);
      }
    };
    explore(state, path, options.depth);
  }
  return report;
}

/** Re-applies a violation's path and returns the state it reached (or throws the same error). */
export function replay<S, M>(rules: GameRules<S, M>, violation: Pick<Violation, 'rootSeed' | 'players' | 'path'>): S {
  let state = rules.setup(violation.players, new Rng(violation.rootSeed));
  violation.path.forEach((move, i) => {
    const player = rules.currentPlayer(state);
    if (player === null) throw new Error(`Game ended before move ${i}`);
    const check = rules.isValidMove(state, player, move as M);
    if (!check.ok) throw new Error(`Move ${i} ${JSON.stringify(move)} rejected: ${check.reason}`);
    state = rules.applyMove(state, player, move as M, rngFor(violation.rootSeed, i, move));
  });
  return state;
}

function checkNode<S, M>(
  rules: GameRules<S, M>,
  state: S,
  players: PlayerId[],
  baseline: string[] | null,
  options: FuzzOptions,
  rng: Rng,
  ai: DistilledEngine,
  report: FuzzReport,
  fail: (check: string, message: string) => void,
): void {
  const attempt = (check: string, fn: () => void) => {
    try {
      fn();
    } catch (error) {
      fail(check, `threw: ${message(error)}`);
    }
  };

  attempt('serializable', () => {
    if (!sameData(JSON.parse(JSON.stringify(state)), state)) fail('serializable', 'state does not survive a JSON round trip');
  });

  const over = rules.isGameOver(state);
  const current = rules.currentPlayer(state);
  if (over !== (current === null)) fail('turn', `isGameOver=${over} but currentPlayer=${current}`);

  attempt('scores', () => {
    const scores = rules.calculateScore(state);
    if (!sameData(Object.keys(scores).sort(), [...players].sort())) fail('scores', `scores cover ${Object.keys(scores)}`);
    for (const [p, s] of Object.entries(scores)) {
      if (!Number.isFinite(s) || (rules.scoring === 'lower-wins' && s < 0)) fail('scores', `${p} scored ${s}`);
    }
    // Chip games are zero-sum once settled.
    const total = Object.values(scores).reduce((a, b) => a + b, 0);
    if (rules.scoring === 'higher-wins' && over && total !== 0) fail('scores', `final scores sum to ${total}, not 0`);
  });

  if (baseline) {
    const ids = cardIds(rules, state)!;
    if (new Set(ids).size !== ids.length) fail('cards', 'a card appears twice');
    if (!sameData(ids, baseline)) fail('cards', `cards in play changed: ${baseline.length} -> ${ids.length}`);
  }

  attempt('hidden-info', () => {
    if (!rules.hiddenFrom) return;
    for (const viewer of players) {
      const json = JSON.stringify(toTableJson(rules, state, viewer));
      const leaked = rules.hiddenFrom(state, viewer).find((id) => json.includes(`"${id}"`));
      if (leaked) fail('hidden-info', `${viewer}'s view shows hidden card ${leaked}`);
    }
  });

  attempt('legal-moves', () => {
    for (const p of players) {
      const legal = rules.legalMoves(state, p);
      if (p !== current && legal.length > 0) fail('legal-moves', `${p} has legal moves out of turn`);
      for (const m of legal) {
        const check = rules.isValidMove(state, p, m);
        if (!check.ok) fail('legal-moves', `listed move ${JSON.stringify(m)} is rejected: ${check.reason}`);
      }
    }
    if (!over && rules.legalMoves(state, current!).length === 0) fail('legal-moves', `${current} has no legal move`);
  });

  if (!over && current) {
    attempt('fallback', () => {
      const m = rules.fallbackMove(state, current);
      const check = rules.isValidMove(state, current, m);
      if (!check.ok) fail('fallback', `fallbackMove ${JSON.stringify(m)} is illegal: ${check.reason}`);
    });
    if (options.checkAi) {
      attempt('ai', () => {
        const { move } = ai.chooseMove(rules, state, current);
        const check = rules.isValidMove(state, current, move);
        if (!check.ok) fail('ai', `distilled AI chose illegal ${JSON.stringify(move)}: ${check.reason}`);
      });
    }
    attempt('junk', () => fuzzValidator(rules, state, current, players, options.junkPerNode, rng, report, fail));
  }
}

/**
 * Throws mutated and malformed moves at isValidMove. It must never throw, must reject anything
 * out of turn, and anything it accepts must be (up to ordering) one of the listed legal moves.
 */
function fuzzValidator<S, M>(
  rules: GameRules<S, M>,
  state: S,
  current: PlayerId,
  players: PlayerId[],
  count: number,
  rng: Rng,
  report: FuzzReport,
  fail: (check: string, message: string) => void,
): void {
  const legal = rules.legalMoves(state, current);
  // Numbers are masked: a game may accept any amount in a range (a poker raise) but list only a few.
  const canonicalLegal = new Set(legal.map(moveShape));
  const pool = junkStrings(rules, state);

  const other = players.find((p) => p !== current);
  if (other && legal.length) {
    const move = legal[rng.int(legal.length)];
    const check = rules.isValidMove(state, other, move);
    if (check.ok) fail('junk', `${other} was allowed to play ${JSON.stringify(move)} out of turn`);
  }

  for (let i = 0; i < count; i++) {
    const junk = mutate(legal.length ? legal[rng.int(legal.length)] : {}, pool, rng);
    report.junkTried++;
    let accepted: boolean;
    try {
      accepted = rules.isValidMove(state, current, junk as M).ok;
    } catch (error) {
      fail('junk', `isValidMove threw on ${JSON.stringify(junk)}: ${message(error)}`);
      continue;
    }
    if (!accepted) continue;
    report.junkAccepted++;
    if (!canonicalLegal.has(moveShape(junk))) fail('junk', `accepted ${JSON.stringify(junk)}, which is not a listed legal move`);
  }
}

/** A random corruption of `move`: swapped type, garbage fields, wrong-typed values, or not an object at all. */
function mutate(move: unknown, pool: string[], rng: Rng): unknown {
  const pick = <T>(items: readonly T[]) => items[rng.int(items.length)];
  const garbage = (): unknown =>
    pick<() => unknown>([
      () => pick(pool),
      () => Array.from({ length: rng.int(4) }, () => pick(pool)),
      () => rng.int(100) - 50,
      () => null,
      () => undefined,
      () => ({}),
      () => true,
    ])();
  switch (rng.int(6)) {
    case 0:
      return pick([null, undefined, 'discard', 42, [], [move]]);
    case 1:
      return { ...(move as object), type: pick(['show', 'draw', 'discard', 'declare', 'fold', '', 7]) };
    case 2: {
      const copy: Record<string, unknown> = { ...(move as object) };
      for (const key of Object.keys(copy)) if (key !== 'type') copy[key] = garbage();
      return copy;
    }
    case 3: {
      const copy: Record<string, unknown> = { ...(move as object) };
      const keys = Object.keys(copy).filter((k) => k !== 'type');
      if (keys.length) delete copy[pick(keys)];
      return copy;
    }
    case 4:
      return { ...(move as object), [pick(['cardId', 'cardIds', 'source', 'extra'])]: garbage() };
    default: {
      // Plausible but wrong: a real card id from somewhere else on the table.
      const copy: Record<string, unknown> = { ...(move as object) };
      if ('cardId' in copy) copy.cardId = pick(pool);
      if ('cardIds' in copy) copy.cardIds = [...(copy.cardIds as string[]), pick(pool)];
      if ('source' in copy) copy.source = pick(['stock', 'discard', 'deck', pick(pool)]);
      return copy;
    }
  }
}

function junkStrings<S, M>(rules: GameRules<S, M>, state: S): string[] {
  const ids = cardIds(rules, state) ?? [];
  return ['ZZ#9', 'JK#7', '', 'stock', 'discard', ...ids.filter((_, i) => i % 3 === 0)];
}

/** JSON with arrays of strings sorted, so ["7S","7H"] and ["7H","7S"] compare equal. */
function moveShape(value: unknown): string {
  return canonical(value).replace(/-?\d+(\.\d+)?/g, '#');
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...v].sort() : v));
}

/** Sorted ids of every card in play, or null if the variant doesn't expose its cards. */
function cardIds<S, M>(rules: GameRules<S, M>, state: S): string[] | null {
  return rules.allCards ? rules.allCards(state).map((c) => c.id).sort() : null;
}

function sample<T>(items: readonly T[], n: number, rng: Rng): T[] {
  return rng.shuffle(items).slice(0, n);
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** Deterministic RNG for the move at `index` along a path, so replays reshuffle identically. */
function rngFor(rootSeed: number, index: number, move: unknown): Rng {
  let h = mix(rootSeed, index);
  for (const ch of JSON.stringify(move) ?? '') h = mix(h, ch.charCodeAt(0));
  return new Rng(h);
}

function mix(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 15;
  return Math.imul(h, 0x27d4eb2f) >>> 0;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Deep equality for plain JSON-like data. Unlike util.isDeepStrictEqual it ignores which realm an
 * object came from (structuredClone and Jest's sandbox use different ones), but still treats
 * Maps, Sets, Dates and class instances as not plain data.
 */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const tag = Object.prototype.toString;
  if (tag.call(a) !== tag.call(b) || (!Array.isArray(a) && tag.call(a) !== '[object Object]')) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameData((a as never)[k], (b as never)[k]));
}
