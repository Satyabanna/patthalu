import { AiDecision, AiDirector } from '@engine/ai/AiDirector';
import { Card } from '@engine/core/Card';
import { currentSeat, DrawDiscardState, findCards } from '@engine/core/DrawDiscard';
import { GameEngine } from '@engine/core/Engine';
import { GameRules, PlayerId } from '@engine/core/RulesInterface';
import { VariantId, VARIANTS } from '@engine/variants';
import { PokerMove, PokerRules, PokerState } from '@engine/variants/Poker';
import { TeenPattiMove, TeenPattiRules, TeenPattiState } from '@engine/variants/TeenPatti';

export type { VariantId };
export type AnyRules = GameRules<unknown, unknown>;

export const HUMAN: PlayerId = 'you';
const AI_NAMES = ['Aarav', 'Meera', 'Kabir', 'Ananya', 'Vikram'];
const AI_HUES = [28, 200, 140, 320, 265];

export interface PlayerInfo {
  id: PlayerId;
  name: string;
  /** Avatar colour. */
  hue: number;
  isHuman: boolean;
}

/** Hold'em carries chip stacks and the button from hand to hand; busted players sit out. */
export interface PokerSession {
  stacks: Record<PlayerId, number>;
  button: PlayerId;
}

export interface GameConfig {
  variant: VariantId;
  opponents: number;
  seed: number;
  poker?: PokerSession;
  /** Online play: every seat at the table, in seating order. Without it: you plus `opponents` AI seats. */
  seats?: PlayerInfo[];
  /** House rules for Least Count and Rummy (room settings). */
  options?: { closedJoker?: boolean; declareRule?: 'classic' | 'pure-4-3' };
}

export const POKER_STARTING_STACK = 1000;

export interface Game {
  config: GameConfig;
  rules: AnyRules;
  engine: GameEngine<unknown, unknown>;
  director: AiDirector<unknown, unknown>;
  players: PlayerInfo[];
}

export function aiPlayer(i: number, taken: readonly string[] = []): PlayerInfo {
  const names = AI_NAMES.filter((n) => !taken.includes(n));
  return { id: `ai${i + 1}`, name: names[i % names.length] ?? `Bot ${i + 1}`, hue: AI_HUES[i % AI_HUES.length], isHuman: false };
}

/** After a Hold'em hand: add each player's net to their stack and move the button one seat left. */
export function nextPokerSession(session: PokerSession | undefined, seatOrder: PlayerId[], scores: Record<PlayerId, number>, button: PlayerId): PokerSession {
  const stacks = { ...(session?.stacks ?? {}) };
  for (const [id, net] of Object.entries(scores)) stacks[id] = (stacks[id] ?? POKER_STARTING_STACK) + net;
  // createGame skips anyone who has busted.
  return { stacks, button: seatOrder[(seatOrder.indexOf(button) + 1) % seatOrder.length] };
}

/**
 * A copy of the state with every card `playerId` may not see replaced by a blank one, so a
 * server can send it to that player. Hidden cards keep their place, so counts still show.
 */
export function redactState(rules: AnyRules, state: unknown, playerId: PlayerId): unknown {
  const hidden = new Set(rules.hiddenFrom?.(state, playerId) ?? []);
  // The draw pile's order is nobody's business (hiddenFrom only covers hands); the cut wild card stays visible.
  const dd = state as Partial<DrawDiscardState>;
  for (const card of dd.stock ?? []) if (card.id !== dd.wildCard?.id) hidden.add(card.id);
  let n = 0;
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      if (typeof obj.id === 'string' && typeof obj.rank === 'number' && 'suit' in obj && hidden.has(obj.id)) return { id: `hidden-${n++}`, rank: 0, suit: null };
      return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, walk(v)]));
    }
    return value;
  };
  const out = walk(state) as Record<string, unknown>;
  // A closed joker: hiding the cut card must also hide which rank is wild.
  if (dd.wildCard && hidden.has(dd.wildCard.id)) out.wildRank = null;
  return out;
}

/** The rules and seating for a config, without dealing. A client of a server uses this to read the state it is sent. */
export function createRules(config: GameConfig): { rules: AnyRules; players: PlayerInfo[] } {
  let players: PlayerInfo[] = config.seats ?? [
    { id: HUMAN, name: 'You', hue: 45, isHuman: true },
    ...Array.from({ length: config.opponents }, (_, i) => aiPlayer(i)),
  ];
  const o = config.options ?? {};
  let rules = (
    config.variant === 'rummy-13'
      ? VARIANTS['rummy-13']({ closedJoker: o.closedJoker ?? false, declareRule: o.declareRule ?? 'classic' })
      : config.variant === 'least-count'
        ? VARIANTS['least-count']({ closedJoker: o.closedJoker ?? false })
        : VARIANTS[config.variant]()
  ) as AnyRules;
  if (config.variant === 'holdem' && config.poker) {
    const { stacks, button } = config.poker;
    const all = players;
    players = all.filter((p) => (stacks[p.id] ?? POKER_STARTING_STACK) > 0);
    // The button moves to the next seat that still has chips.
    const from = all.findIndex((p) => p.id === button);
    const nextButton = [0, 1, 2, 3, 4, 5].map((k) => all[(from + k) % all.length]).find((p) => players.includes(p))!;
    rules = new PokerRules({ stacks: players.map((p) => stacks[p.id] ?? POKER_STARTING_STACK), button: players.indexOf(nextButton) }) as AnyRules;
  }
  return { rules, players };
}

export function createGame(config: GameConfig): Game {
  const { rules, players } = createRules(config);
  const engine = new GameEngine(rules, players.map((p) => p.id), config.seed);
  const director = new AiDirector(rules, { mode: 'offline', seed: config.seed, logger: { warn: () => {} } });
  return { config, rules, engine, director, players };
}

export type EventKind =
  | 'draw-stock'
  | 'draw-discard'
  | 'discard'
  | 'declare'
  | 'show'
  | 'see'
  | 'chaal'
  | 'raise'
  | 'pack'
  | 'fold'
  | 'check'
  | 'call'
  | 'allin';

/** One move as the table saw it. Only public information: a stock draw never names the card. */
export interface TableEvent {
  key: number;
  playerId: PlayerId;
  kind: EventKind;
  text: string;
  cards: Card[];
  /** Chips put in, for Teen Patti bets. */
  amount?: number;
  decision?: AiDecision<unknown>;
  /** State before an AI move, so its weighed options can be described. */
  before?: unknown;
}

export function describeEvent(rules: AnyRules, before: unknown, playerId: PlayerId, move: unknown): Omit<TableEvent, 'key' | 'decision'> {
  if (rules instanceof PokerRules) {
    const state = before as PokerState;
    const seat = state.seats[state.turn];
    const m = move as PokerMove;
    const base = { playerId, cards: [] as Card[] };
    switch (m.type) {
      case 'fold':
        return { ...base, kind: 'fold', text: 'Fold' };
      case 'check':
        return { ...base, kind: 'check', text: 'Check' };
      case 'call': {
        const amount = Math.min(rules.owes(state, seat), seat.stack);
        return { ...base, kind: 'call', text: `Call ${amount}`, amount };
      }
      case 'raise':
        return { ...base, kind: 'raise', text: `${state.currentBet === 0 ? 'Bet' : 'Raise to'} ${m.to}`, amount: m.to - seat.committed };
      case 'allin':
        return { ...base, kind: 'allin', text: `All-in ${seat.committed + seat.stack}`, amount: seat.stack };
    }
  }
  if (rules instanceof TeenPattiRules) {
    const state = before as TeenPattiState;
    const seat = state.seats[state.turn];
    const costs = rules.costs(seat, state.stake);
    const m = move as TeenPattiMove;
    const base = { playerId, cards: [] as Card[] };
    switch (m.type) {
      case 'see':
        return { ...base, kind: 'see', text: 'Looked at cards' };
      case 'chaal':
        return { ...base, kind: 'chaal', text: `${seat.seen ? 'Chaal' : 'Blind'} ${costs.chaal}`, amount: costs.chaal };
      case 'raise':
        return { ...base, kind: 'raise', text: `Raise ${costs.raise}`, amount: costs.raise };
      case 'pack':
        return { ...base, kind: 'pack', text: 'Packed' };
      case 'show':
        return { ...base, kind: 'show', text: 'Show!', amount: costs.show };
    }
  }
  const state = before as DrawDiscardState;
  const m = move as { type: string; source?: string; cardId?: string; cardIds?: string[] };
  const hand = currentSeat(state).hand;
  switch (m.type) {
    case 'draw':
      return m.source === 'stock'
        ? { playerId, kind: 'draw-stock', text: 'Drew from deck', cards: [] }
        : { playerId, kind: 'draw-discard', text: 'Picked up', cards: [state.discardPile.at(-1)!] };
    case 'discard':
      return { playerId, kind: 'discard', text: 'Discarded', cards: findCards(hand, m.cardIds ?? [m.cardId!]) ?? [] };
    case 'declare':
      return { playerId, kind: 'declare', text: 'Declared!', cards: findCards(hand, [m.cardId!]) ?? [] };
    default:
      return { playerId, kind: 'show', text: 'Show!', cards: [] };
  }
}

export const VARIANT_INFO: Record<VariantId, { title: string; tagline: string; players: [number, number]; rules: string[] }> = {
  'least-count': {
    title: 'Least Count',
    tagline: 'Shed points, then call Show.',
    players: [2, 6],
    rules: [
      '13 cards each from two decks. A = 10, 2–10 face value, J/Q/K = 10. Jokers and the wild rank are worth 0.',
      'A pure run (3+ same-suit cards in a row, no jokers) scores 0.',
      'Once you hold two pure runs, one of 4+ cards and one of 3+, sets of one rank (jokers allowed) score 0 too.',
      'The open card is never a joker. In a closed-joker room you see the joker once you hold the 4 + 3 pure runs.',
      'Each turn: draw one card, then discard one card.',
      'Call Show at the start of your turn when your score is 10 or less.',
      'Show wins if nobody is lower (a tie counts for you). If someone is lower, it costs 40 points.',
    ],
  },
  'rummy-13': {
    title: '13-Card Rummy',
    tagline: 'Build sequences and sets, then declare.',
    players: [2, 6],
    rules: [
      'Each turn: draw from the deck or the open card, then discard one card.',
      'Declare when all 13 cards are grouped: at least two sequences, one of them pure (a "4 + 3 pure" room needs two pure sequences, of 4+ and 3+ cards).',
      'The open card is never a joker. In a closed-joker room you see the joker once you hold a 4-card and a 3-card pure sequence.',
      'Pure sequence: same-suit run with no jokers. Jokers fill gaps in impure sequences and sets.',
      'Losers pay their loose points (A/J/Q/K = 10), capped at 80. A wrong declaration costs 80.',
    ],
  },
  holdem: {
    title: "Texas Hold'em",
    tagline: 'No-limit poker: two cards, five on the board.',
    players: [2, 6],
    rules: [
      'Blinds 5/10 and 1,000 chips each. You get two hole cards; five shared cards come on the flop, turn and river.',
      'Make the best five-card hand from your two cards and the board. Suits never break ties.',
      'Straight flush > four of a kind > full house > flush > straight > three of a kind > two pair > pair > high card.',
      'Fold, check, call, or raise. A raise must be at least the last raise; you can always go all-in.',
      'Stacks carry from hand to hand and the button moves left. A player with no chips sits out.',
    ],
  },
  'teen-patti': {
    title: 'Teen Patti',
    tagline: 'Three cards, blind bets and nerve.',
    players: [2, 6],
    rules: [
      'Trail > pure sequence > sequence > color > pair > high card.',
      'Blind players bet the stake; once you see your cards you bet double.',
      'Chaal to stay in, raise to double the stake, pack to fold.',
      'With two players left, either can call a Show. The last player standing takes the pot.',
    ],
  },
};
