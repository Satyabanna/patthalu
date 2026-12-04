import { Card, cardCode, cardColor, rankLabel, SUITS } from '../core/Card';
import { currentSeat, DrawDiscardState, findCards } from '../core/DrawDiscard';
import { GameRules, PlayerId } from '../core/RulesInterface';
import { LeastCountMove, LeastCountRules } from '../variants/LeastCount';
import { PokerMove, PokerRules, PokerState } from '../variants/Poker';
import { bestHand, describePokerHand } from '../variants/PokerHands';
import { RummyMove, RummyRules } from '../variants/Rummy';
import { analyzeHand } from '../variants/RummyMelds';
import { TeenPattiMove, TeenPattiRules, TeenPattiState } from '../variants/TeenPatti';
import { CATEGORY_LABELS, evaluateThreeCard } from '../variants/ThreeCardHands';

/** Human-readable text for the terminal. Cards print as codes ("10H", "JK"); the copy suffix is hidden. */

let colorOutput = false;

/** Print red suits (hearts, diamonds) in red. Only for real terminals; tests and pipes stay plain. */
export function setColorOutput(on: boolean): void {
  colorOutput = on;
}

export function cardText(card: Card): string {
  const code = cardCode(card);
  if (!colorOutput) return code;
  return cardColor(card) === 'red' ? `\x1b[31m${code}\x1b[0m` : `\x1b[1m${code}\x1b[0m`;
}

export function cardList(cards: readonly Card[]): string {
  return cards.map(cardText).join(' ');
}

/** Sorted by suit, then rank; jokers last. */
export function sortHand(cards: readonly Card[]): Card[] {
  const suitOrder = (c: Card) => (c.suit === null ? SUITS.length : SUITS.indexOf(c.suit));
  return [...cards].sort((a, b) => suitOrder(a) - suitOrder(b) || a.rank - b.rank);
}

type AnyRules = GameRules<unknown, unknown>;

export function describeMove(rules: AnyRules, state: unknown, move: unknown): string {
  if (rules instanceof PokerRules) return describePokerMove(rules, state as PokerState, move as PokerMove);
  if (rules instanceof TeenPattiRules) return describeTeenPattiMove(rules, state as TeenPattiState, move as TeenPattiMove);
  const table = state as DrawDiscardState;
  const m = move as LeastCountMove | RummyMove;
  switch (m.type) {
    case 'show':
      return 'Show (end the round)';
    case 'draw':
      return m.source === 'stock' ? 'Draw from the stock' : `Pick up ${cardText(table.discardPile.at(-1)!)} from the discard pile`;
    case 'discard': {
      const hand = currentSeat(table).hand;
      const ids = 'cardIds' in m ? m.cardIds : [m.cardId];
      const cards = findCards(hand, ids) ?? [];
      // Breaking a zero-scoring run can raise the score, so show the change with its sign.
      const shed = rules instanceof LeastCountRules ? rules.scoreShed(hand, ids, table.wildRank) : null;
      const points = shed === null ? '' : ` (${shed >= 0 ? '-' : '+'}${Math.abs(shed)} pts)`;
      return `Discard ${cardList(cards)}${points}`;
    }
    case 'declare': {
      const card = findCards(currentSeat(table).hand, [m.cardId])?.[0];
      return `Declare, discarding ${card ? cardText(card) : m.cardId}`;
    }
    default:
      return JSON.stringify(move);
  }
}

function describePokerMove(rules: PokerRules, state: PokerState, move: PokerMove): string {
  const seat = state.seats[state.turn];
  switch (move.type) {
    case 'fold':
      return 'Fold';
    case 'check':
      return 'Check';
    case 'call':
      return `Call ${Math.min(rules.owes(state, seat), seat.stack)}`;
    case 'raise':
      return `${state.currentBet === 0 ? 'Bet' : 'Raise to'} ${move.to}`;
    case 'allin':
      return `All-in ${seat.committed + seat.stack}`;
  }
}

function describeTeenPattiMove(rules: TeenPattiRules, state: TeenPattiState, move: TeenPattiMove): string {
  const seat = state.seats[state.turn];
  const costs = rules.costs(seat, state.stake);
  switch (move.type) {
    case 'see':
      return 'See your cards';
    case 'chaal':
      return `Chaal (bet ${costs.chaal})`;
    case 'raise':
      return `Raise the stake to ${state.stake * 2} (bet ${costs.raise})`;
    case 'pack':
      return 'Pack (fold)';
    case 'show': {
      const other = state.seats.find((s) => !s.packed && s.id !== seat.id);
      return `Show against ${other?.id} (bet ${costs.show})`;
    }
  }
}

/** Shortcuts a player can type instead of a move number, e.g. "s", "d", "show", "7h 7s", "declare kd", "c". */
export function moveAliases(rules: AnyRules, state: unknown, move: unknown): string[] {
  if (rules instanceof PokerRules) {
    const m = move as PokerMove;
    if (m.type === 'raise') return [`r ${m.to}`, `raise ${m.to}`, `bet ${m.to}`].map(normaliseInput);
    return { fold: ['f', 'fold'], check: ['k', 'check'], call: ['c', 'call'], allin: ['a', 'allin', 'all-in'] }[m.type];
  }
  if (rules instanceof TeenPattiRules) {
    const aliases: Record<TeenPattiMove['type'], string[]> = {
      see: ['see', 'look'],
      chaal: ['c', 'chaal', 'call'],
      raise: ['r', 'raise'],
      pack: ['p', 'pack', 'fold'],
      show: ['show'],
    };
    return aliases[(move as TeenPattiMove).type] ?? [];
  }
  const table = state as DrawDiscardState;
  const m = move as LeastCountMove | RummyMove;
  const codes = (ids: string[]) =>
    (findCards(currentSeat(table).hand, ids) ?? [])
      .map(cardCode)
      .sort()
      .join(' ');
  switch (m.type) {
    case 'show':
      return ['show'];
    case 'draw':
      return m.source === 'stock' ? ['s', 'stock'] : ['d', 'pick', 'pickup'];
    case 'discard':
      return [codes('cardIds' in m ? m.cardIds : [m.cardId]).toLowerCase()];
    case 'declare':
      return [`declare ${codes([m.cardId]).toLowerCase()}`];
    default:
      return [];
  }
}

export function shortcutHelp(rules: AnyRules): string {
  if (rules instanceof PokerRules) return 'Type a move number, or: f = fold, k = check, c = call, a = all-in, "r 60" = raise to 60.';
  if (rules instanceof TeenPattiRules) return 'Type a move number, or: see, c = chaal, r = raise, p = pack, show.';
  return 'Type a move number, or: s = draw from stock, d = pick up the discard, show, card codes to discard (e.g. "kd" or "7h 7s"), "declare kd".';
}

/** Normalises typed input the way aliases are written: lower case, single spaces, card codes sorted. */
export function normaliseInput(text: string): string {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words[0] === 'declare') return ['declare', ...words.slice(1).sort()].join(' ');
  return words.length > 1 ? [...words].sort().join(' ') : (words[0] ?? '');
}

/** Lines describing the table from `playerId`'s seat. */
export function describeTable(rules: AnyRules, state: unknown, playerId: PlayerId): string[] {
  if (rules instanceof PokerRules) return describePokerTable(rules, state as PokerState, playerId);
  if (rules instanceof TeenPattiRules) return describeTeenPattiTable(rules, state as TeenPattiState, playerId);
  const table = state as DrawDiscardState;
  const seat = table.seats.find((s) => s.id === playerId)!;
  const lines = [
    `Wild: ${table.wildRank === null ? 'none' : `${table.wildCard ? cardText(table.wildCard) : '?'} (every ${rankLabel(table.wildRank)} is a joker)`}`,
    `Discard pile: ${table.discardPile.length ? cardText(table.discardPile.at(-1)!) : '(empty)'}   Stock: ${table.stock.length} cards`,
    `Opponents: ${table.seats
      .filter((s) => s.id !== playerId)
      .map((s) => `${s.id} (${s.hand.length} cards)`)
      .join(', ')}`,
    `Your hand: ${cardList(sortHand(seat.hand))}`,
  ];
  if (rules instanceof LeastCountRules) {
    const { score, zeroGroups } = rules.scoreBreakdown(seat.hand, table.wildRank);
    const groups = zeroGroups.map((g) => `[${cardList(g.cards)}] ${g.kind}`).join('  ');
    lines.push(`Your score: ${score}${groups ? ` (zero: ${groups})` : ''}; show allowed at ${rules.options.showThreshold} or less`);
  }
  if (rules instanceof RummyRules) {
    const analysis = analyzeHand(seat.hand, table.wildRank);
    const groups = analysis.arrangement?.groups.map((g) => `[${cardList(g.cards)}] ${g.kind}`) ?? [];
    lines.push(`Best arrangement: ${groups.length ? groups.join('  ') : 'no pure sequence + second sequence yet'}`);
    if (analysis.arrangement?.deadwood.length) lines.push(`Loose cards: ${cardList(sortHand(analysis.arrangement.deadwood))}`);
    lines.push(`Points if someone declares now: ${Math.min(rules.options.maxPoints, analysis.penalty)}`);
  }
  return lines;
}

function describePokerTable(rules: PokerRules, state: PokerState, playerId: PlayerId): string[] {
  const me = state.seats.find((s) => s.id === playerId)!;
  const pot = state.seats.reduce((sum, s) => sum + s.total, 0);
  const tag = (s: PokerState['seats'][number], i: number) =>
    `${s.id === playerId ? 'you' : s.id}${i === state.button ? ' (D)' : ''} ${s.folded ? 'folded' : s.allIn ? 'all-in' : s.stack}${s.committed ? `, bet ${s.committed}` : ''}`;
  const lines = [
    `${state.street[0].toUpperCase()}${state.street.slice(1)}   Pot: ${pot}   Blinds ${state.smallBlind}/${state.bigBlind}`,
    `Board: ${state.board.length ? cardList(state.board) : '(none yet)'}`,
    `Players: ${state.seats.map(tag).join(' | ')}`,
    `Your cards: ${cardList(me.hand)}${state.board.length >= 3 ? `  -> ${describePokerHand(bestHand([...me.hand, ...state.board]))}` : ''}   To call: ${rules.owes(state, me)}`,
  ];
  return lines;
}

function describeTeenPattiTable(rules: TeenPattiRules, state: TeenPattiState, playerId: PlayerId): string[] {
  const me = state.seats.find((s) => s.id === playerId)!;
  const status = (s: TeenPattiState['seats'][number]) => (s.packed ? 'packed' : s.seen ? 'seen' : 'blind');
  return [
    `Pot: ${state.pot} (limit ${rules.options.potLimit})   Stake: ${state.stake} (blind pays ${state.stake}, seen pays ${state.stake * 2})`,
    `Players: ${state.seats.map((s) => `${s.id === playerId ? 'you' : s.id} ${status(s)}, in for ${s.contributed}`).join(' | ')}`,
    me.seen ? `Your cards: ${cardList(sortHand(me.hand))}  -> ${CATEGORY_LABELS[evaluateThreeCard(me.hand).category]}` : 'Your cards: (playing blind)',
  ];
}

/** Feedback after the human's own move: the card they drew, or the cards they just looked at. */
export function afterHumanMove(rules: AnyRules, after: unknown, playerId: PlayerId, move: unknown): string[] {
  const m = move as { type?: string };
  if (rules instanceof TeenPattiRules && m.type === 'see') {
    const hand = (after as TeenPattiState).seats.find((s) => s.id === playerId)!.hand;
    return [`Your cards: ${cardList(sortHand(hand))}  -> ${CATEGORY_LABELS[evaluateThreeCard(hand).category]}`];
  }
  if (m.type === 'draw') {
    const drawn = (after as DrawDiscardState).seats.find((s) => s.id === playerId)!.hand.at(-1)!;
    return [`You drew ${cardText(drawn)}.`];
  }
  return [];
}

/** What an opponent may see of an AI move: a stock draw stays hidden. */
export function describeAiMove(rules: AnyRules, state: unknown, move: unknown): string {
  const m = move as { type?: string; source?: string };
  if (m.type === 'draw' && m.source === 'stock') return 'Draws from the stock';
  if (rules instanceof TeenPattiRules && m.type === 'see') return 'Looks at their cards';
  return describeMove(rules, state, move);
}

export function describeResult(rules: AnyRules, state: unknown): string[] {
  if (rules instanceof PokerRules) {
    const s = state as PokerState;
    const r = s.result!;
    const lines = r.pots.map((p, i) => `=== ${i === 0 ? 'Main pot' : `Side pot ${i}`} ${p.amount}: ${p.winners.join(' & ')} ${r.how === 'fold' ? '(everyone else folded)' : ''}===`);
    if (s.board.length) lines.push(`Board: ${cardList(s.board)}`);
    for (const seat of s.seats) {
      const shown = r.best[seat.id] ? `${cardList(seat.hand)}  ${r.best[seat.id].label}` : seat.folded ? '(folded)' : '(not shown)';
      const net = r.scores[seat.id];
      lines.push(`  ${seat.id.padEnd(5)} ${(net > 0 ? `+${net}` : String(net)).padStart(6)} chips   ${shown}`);
    }
    return lines;
  }
  if (rules instanceof TeenPattiRules) {
    const s = state as TeenPattiState;
    const r = s.result!;
    const how = { 'last-standing': 'everyone else packed', show: `show asked by ${r.showRequestedBy}`, 'pot-limit': 'pot limit reached' }[r.how];
    const lines = [`=== Round over: ${r.winners.join(' & ')} won the pot of ${s.pot} (${how}) ===`];
    for (const seat of s.seats) {
      const shown = seat.id in r.revealed ? `${cardList(sortHand(seat.hand))}  ${CATEGORY_LABELS[evaluateThreeCard(seat.hand).category]}` : '(not shown)';
      const net = r.scores[seat.id];
      lines.push(`  ${seat.id.padEnd(5)} ${(net > 0 ? `+${net}` : String(net)).padStart(5)} chips   ${shown}`);
    }
    return lines;
  }
  const s = state as DrawDiscardState;
  const r = s.result!;
  const lines = [`=== Round over: ${r.declaredBy} ${r.valid ? 'won it' : 'made a wrong call'} ===`];
  for (const seat of s.seats) lines.push(`  ${seat.id.padEnd(5)} ${String(r.scores[seat.id]).padStart(3)} pts   ${cardList(sortHand(seat.hand))}`);
  return lines;
}
