import { GameRules } from '../core/RulesInterface';
import { LeastCountRules } from '../variants/LeastCount';
import { PokerRules } from '../variants/Poker';
import { RummyRules } from '../variants/Rummy';
import { TeenPattiRules } from '../variants/TeenPatti';

export const SYSTEM_PROMPT = `You are an expert card player taking one turn in a card game.
You see only what your seat may see; opponents' cards (and your own, while playing blind) are hidden.
Choose exactly one move from the numbered list of legal moves you are given. Play to win.
Reply with brief reasoning (one or two sentences) and chosen_move_index, the number of your chosen move.

Card notation: rank + suit + "#copy", e.g. "10H#0" is the ten of hearts, "QS#1" the queen of spades from the second deck.
Suits: H hearts and D diamonds are red; S spades and C clubs are black. "JK#n" is a printed joker.`;

/** Rules summary for the variant, built from its live options so the prompt never drifts from the engine. */
export function describeVariant(rules: GameRules<unknown, unknown>): string {
  if (rules instanceof LeastCountRules) {
    const o = rules.options;
    return `Game: Least Count. Lower score is better.
Card points: A=10, 2-10 face value, J/Q/K=10. Printed jokers and every card of the wild rank are worth 0.
Each player holds ${o.handSize} cards.
Zero-scoring groups: a pure run of 3+ consecutive cards of the same suit scores 0 (A-2-3 and Q-K-A allowed; jokers cannot fill gaps).
${o.setsAfterPure ? "Once your hand holds two pure runs, one of 4+ cards and one of 3+ cards, sets of 3-4 cards of one rank in different suits (jokers may substitute) also score 0." : "Same-rank sets (e.g. 5-5-5) do NOT score 0: they count their points."}${o.closedJoker ? "\nThe wild joker is closed: you only learn the wild rank once you hold a 4-card and a 3-card pure run." : ""}
A turn is: draw one card (stock, or the top of the discard pile), then ${o.multiDiscard ? "discard one or more cards that all share one rank (you must keep at least one card)" : "discard exactly one card"}.
Instead of drawing, at the start of your turn you may "show" if your hand scores ${o.showThreshold} or less. That ends the round.
If your score is the lowest${o.callerWinsTies ? " (a tie counts for you)" : " (strictly; a tie counts against you)"} you score 0 and everyone else scores their hand. If anyone is lower, you score ${o.wrongShowPenalty} and the lowest hand scores 0.
Strategy notes: shed high loose cards, keep cards that build same-suit runs, keep jokers${o.multiDiscard ? ", dump same-rank cards together, watch opponents' card counts before showing" : ", and remember opponents keep zero runs too: a low score is not always the lowest"}.`;
  }
  if (rules instanceof RummyRules) {
    const o = rules.options;
    return `Game: 13-card Indian Rummy (points). Lower score is better.
Each turn: draw (stock or top of the discard pile; jokers cannot be picked from the discard pile), then discard one card, or "declare".
To declare, the 13 cards left after your discard must all be in valid groups, ${o.declareRule === 'pure-4-3' ? "including two pure sequences, one of 4+ cards and one of 3+ cards; the rest may be sets or impure sequences" : "with at least two sequences, at least one of them pure"}.${o.closedJoker ? "\nThe wild joker is closed: you only learn the wild rank once you hold a 4-card and a 3-card pure sequence." : ""}
Pure sequence: 3+ consecutive cards of one suit, no joker substituting (A-2-3 and Q-K-A are fine, K-A-2 is not). Impure sequence: jokers fill gaps.
Set: 3-4 cards of one rank in different suits; jokers may substitute. Printed jokers and every card of the wild rank are jokers.
Card points: A/J/Q/K=10, 2-10 face value, jokers 0. The first open card is never a joker. A wrong declaration costs you ${o.wrongDeclarationPenalty}. Losing hands pay their ungrouped points, capped at ${o.maxPoints}.
Strategy notes: build a pure sequence first, discard high unconnected cards early, never discard jokers, avoid picking up discards you don't need.`;
  }
  if (rules instanceof TeenPattiRules) {
    const o = rules.options;
    return `Game: 3-card Teen Patti. Your score is net chips won; higher is better.
Hand ranking, best first: trail (three of a kind, AAA top) > pure sequence (same-suit run) > sequence (run; A-2-3 top, then A-K-Q, then K-Q-J...) > color (same suit) > pair > high card.
Everyone anted ${o.boot}. Blind players have not looked at their cards and bet the stake; seen players bet double the stake.
Moves: "see" looks at your cards (your turn continues). "chaal" stays in at the current stake. "raise" doubles the stake (up to ${o.maxStake}) and bets it.
"pack" folds and loses what you have put in. "show" (only when two players are left) pays a chaal and compares hands; on a tie the player who asked loses.
The last player left wins the pot. When the pot reaches ${o.potLimit}, all remaining hands are shown and the best wins.
Strategy notes: playing blind is cheap but uninformed; fold weak hands once seen unless the pot justifies a bluff; raise strong hands; hands lose value against more opponents.`;
  }
  if (rules instanceof PokerRules) {
    const o = rules.options;
    return `Game: No-Limit Texas Hold'em. Your score is net chips won this hand; higher is better.
Blinds ${o.smallBlind}/${o.bigBlind}. You hold two hole cards; up to five shared board cards come on the flop (3), turn (1) and river (1).
Make the best five-card hand from your two cards and the board (use both, one or neither).
Ranking: straight flush > four of a kind > full house > flush > straight > three of a kind > two pair > pair > high card. A-2-3-4-5 is the lowest straight. Suits never break ties.
Moves: fold, check (only when you owe nothing), call, raise to a total for this street (minimum: the last full raise increment above the current bet; a bet when nobody has bet is at least the big blind), or all-in.
Strategy notes: play fewer, stronger hands from early position; use pot odds (call cost / final pot) against your chance to win; bigger bets get called by stronger hands; bluff selectively.`;
  }
  return `Game: ${rules.name}.`;
}
