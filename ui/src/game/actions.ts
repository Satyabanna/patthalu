import { currentSeat, DrawDiscardState, findCards } from '@engine/core/DrawDiscard';
import { PlayerId } from '@engine/core/RulesInterface';
import { LeastCountRules } from '@engine/variants/LeastCount';
import { RummyRules } from '@engine/variants/Rummy';
import { PokerMove, PokerRules, PokerState } from '@engine/variants/Poker';
import { TeenPattiRules, TeenPattiState } from '@engine/variants/TeenPatti';
import { AnyRules } from './session';

export type ButtonTone = 'red' | 'orange' | 'blue' | 'green' | 'purple';

export interface ActionButton {
  id: string;
  label: string;
  /** Small second line, e.g. a chip cost or points shed. */
  sub?: string;
  tone: ButtonTone;
  move: unknown;
  enabled: boolean;
  /** Ask before playing a move that is legal but costly. */
  confirm?: { title: string; body: string; confirmLabel: string };
}

export interface TurnUi {
  hint: string;
  buttons: ActionButton[];
  canDrawStock: boolean;
  canDrawDiscard: boolean;
  selection: 'none' | 'single' | 'same-rank';
}

const legal = (rules: AnyRules, state: unknown, playerId: PlayerId, move: unknown) => rules.isValidMove(state, playerId, move).ok;

/** What the human can do right now, given the cards they have selected. */
export function turnUi(rules: AnyRules, state: unknown, playerId: PlayerId, selected: string[], waitingFor: string | null): TurnUi {
  const myTurn = waitingFor === null;
  const off = (b: ActionButton): ActionButton => ({ ...b, enabled: myTurn && b.enabled && legal(rules, state, playerId, b.move) });

  if (rules instanceof PokerRules) {
    const s = state as PokerState;
    const me = s.seats.find((x) => x.id === playerId)!;
    const owes = rules.owes(s, me);
    const legal = myTurn ? (rules.legalMoves(s, playerId) as PokerMove[]) : [];
    const has = (type: PokerMove['type']) => legal.some((m) => m.type === type);
    const raises = legal.filter((m): m is Extract<PokerMove, { type: 'raise' }> => m.type === 'raise');
    const names = ['Min', '½ Pot', 'Pot'];
    const buttons: ActionButton[] = [
      { id: 'fold', label: 'Fold', tone: 'red', move: { type: 'fold' }, enabled: has('fold') },
      owes > 0
        ? { id: 'call', label: 'Call', sub: String(Math.min(owes, me.stack)), tone: 'green', move: { type: 'call' }, enabled: has('call') }
        : { id: 'check', label: 'Check', tone: 'green', move: { type: 'check' }, enabled: has('check') },
      ...raises.slice(0, 3).map((m, i): ActionButton => ({
        id: `raise-${i}`,
        label: s.currentBet === 0 ? (i === 0 ? 'Bet' : names[i]) : i === 0 ? 'Raise' : names[i],
        sub: String(m.to),
        tone: 'orange',
        move: m,
        enabled: true,
      })),
      { id: 'allin', label: 'All-in', sub: String(me.committed + me.stack), tone: 'purple', move: { type: 'allin' }, enabled: has('allin') },
    ];
    const hint = !myTurn
      ? me.folded
        ? `You folded · waiting for ${waitingFor}…`
        : `Waiting for ${waitingFor}…`
      : owes > 0
        ? `${owes} to call · pot odds ${Math.round((owes / (s.seats.reduce((a, x) => a + x.total, 0) + owes)) * 100)}%`
        : 'Check, or bet to build the pot';
    return { hint, buttons: buttons.map((b) => ({ ...b, enabled: myTurn && b.enabled })), canDrawStock: false, canDrawDiscard: false, selection: 'none' };
  }

  if (rules instanceof TeenPattiRules) {
    const s = state as TeenPattiState;
    const me = s.seats.find((x) => x.id === playerId)!;
    const costs = rules.costs(me, s.stake);
    const atLimit = s.stake * 2 > rules.options.maxStake;
    const buttons = [
      { id: 'pack', label: 'Pack', tone: 'red', move: { type: 'pack' }, enabled: true },
      { id: 'see', label: 'See', tone: 'purple', move: { type: 'see' }, enabled: !me.seen },
      { id: 'chaal', label: me.seen ? 'Chaal' : 'Blind', sub: `${costs.chaal}`, tone: 'green', move: { type: 'chaal' }, enabled: true },
      { id: 'raise', label: 'Raise', sub: atLimit ? 'max stake' : `${costs.raise}`, tone: 'orange', move: { type: 'raise' }, enabled: true },
      { id: 'show', label: 'Show', sub: `${costs.show}`, tone: 'blue', move: { type: 'show' }, enabled: true },
    ].map((b) => off(b as ActionButton));
    const hint = !myTurn
      ? me.packed
        ? `You packed · waiting for ${waitingFor}…`
        : `Waiting for ${waitingFor}…`
      : atLimit
        ? `The stake is at its limit (${rules.options.maxStake}), so no more raises: chaal, show or pack`
        : me.seen
          ? 'Chaal to stay in, raise to push, or pack'
          : "You're playing blind: bet cheap, or See your cards";
    return { hint, buttons, canDrawStock: false, canDrawDiscard: false, selection: 'none' };
  }

  const table = state as DrawDiscardState;
  const drawPhase = table.phase === 'draw';
  const canDrawStock = myTurn && legal(rules, state, playerId, { type: 'draw', source: 'stock' });
  const canDrawDiscard = myTurn && legal(rules, state, playerId, { type: 'draw', source: 'discard' });

  if (rules instanceof LeastCountRules) {
    const hand = myTurn ? currentSeat(table).hand : [];
    const shed = selected.length && myTurn && !drawPhase ? rules.scoreShed(hand, selected, table.wildRank) : null;
    const buttons = [
      { id: 'discard', label: 'Discard', sub: shed === null ? undefined : `${shed >= 0 ? '−' : '+'}${Math.abs(shed)} pts`, tone: 'orange', move: { type: 'discard', cardIds: selected }, enabled: selected.length > 0 },
      { id: 'show', label: 'Show', sub: `≤ ${rules.options.showThreshold}`, tone: 'blue', move: { type: 'show' }, enabled: true },
    ].map((b) => off(b as ActionButton));
    const multi = rules.options.multiDiscard;
    const hint = !myTurn
      ? `Waiting for ${waitingFor}…`
      : drawPhase
        ? buttons[1].enabled
          ? 'Your score is low enough: call Show, or draw a card'
          : 'Draw from the deck or pick up the open card'
        : multi
          ? 'Select cards of one rank to discard'
          : 'Select a card to discard';
    return { hint, buttons, canDrawStock, canDrawDiscard, selection: drawPhase ? 'none' : multi ? 'same-rank' : 'single' };
  }

  if (rules instanceof RummyRules) {
    const card = selected[0];
    const hand = myTurn ? currentSeat(table).hand : [];
    const completes = card && !drawPhase && myTurn ? rules.analyze(hand.filter((c) => c.id !== card), table.wildRank).canDeclare : false;
    const canFinish = !drawPhase && myTurn && hand.some((c) => rules.analyze(hand.filter((x) => x !== c), table.wildRank).canDeclare);
    const buttons = [
      { id: 'discard', label: 'Discard', tone: 'orange', move: { type: 'discard', cardId: card }, enabled: selected.length === 1 },
      {
        id: 'declare',
        label: 'Declare',
        tone: 'blue',
        move: { type: 'declare', cardId: card },
        enabled: selected.length === 1,
        confirm: completes
          ? undefined
          : {
              title: 'Declare an incomplete hand?',
              body: `Your other 13 cards don't make two sequences (one pure) with everything grouped. A wrong declaration costs ${rules.options.wrongDeclarationPenalty} points.`,
              confirmLabel: `Declare anyway (−${rules.options.wrongDeclarationPenalty})`,
            },
      },
    ].map((b) => off(b as ActionButton));
    const hint = !myTurn
      ? `Waiting for ${waitingFor}…`
      : drawPhase
        ? 'Draw from the deck or pick up the open card'
        : canFinish
          ? 'Your hand is complete: select the card to finish with and Declare!'
          : 'Select a card to discard';
    return { hint, buttons, canDrawStock, canDrawDiscard, selection: drawPhase ? 'none' : 'single' };
  }

  return { hint: '', buttons: [], canDrawStock: false, canDrawDiscard: false, selection: 'none' };
}

/** Applies a click on a card to the current selection. */
export function toggleSelection(state: unknown, playerId: PlayerId, mode: TurnUi['selection'], selected: string[], cardId: string): string[] {
  if (mode === 'none') return selected;
  if (selected.includes(cardId)) return selected.filter((id) => id !== cardId);
  if (mode === 'single') return [cardId];
  // Same rank only: picking a different rank starts a new selection.
  const hand = (state as DrawDiscardState).seats.find((s) => s.id === playerId)!.hand;
  const [first] = findCards(hand, selected.slice(0, 1)) ?? [];
  const [card] = findCards(hand, [cardId]) ?? [];
  return first && card && first.rank === card.rank ? [...selected, cardId] : [cardId];
}
