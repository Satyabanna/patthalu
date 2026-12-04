export type Suit = 'S' | 'H' | 'D' | 'C';
export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];

/**
 * rank: 1 = Ace, 2-10 = pips, 11 = J, 12 = Q, 13 = K, 0 = printed joker (suit is null).
 * `id` is unique within a game, even when several decks are shuffled together.
 */
export interface Card {
  readonly id: string;
  readonly rank: number;
  readonly suit: Suit | null;
}

export const JOKER_RANK = 0;
export const ACE = 1;
export const KING = 13;

const RANK_LABELS = ['JK', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export function rankLabel(rank: number): string {
  return RANK_LABELS[rank];
}

/** Human-readable code without the copy suffix, e.g. "10H", "QS", "JK". */
export function cardCode(card: Pick<Card, 'rank' | 'suit'>): string {
  return card.rank === JOKER_RANK ? 'JK' : `${RANK_LABELS[card.rank]}${card.suit}`;
}

export type CardColor = 'red' | 'black';

/** Hearts and diamonds are red, spades and clubs black; printed jokers have no colour. */
export function cardColor(card: Pick<Card, 'suit'>): CardColor | null {
  if (card.suit === null) return null;
  return card.suit === 'H' || card.suit === 'D' ? 'red' : 'black';
}

export function isPrintedJoker(card: Card): boolean {
  return card.rank === JOKER_RANK;
}

export interface DeckOptions {
  decks?: number;
  printedJokers?: number;
}

export function createDeck({ decks = 1, printedJokers = 0 }: DeckOptions = {}): Card[] {
  const cards: Card[] = [];
  for (let d = 0; d < decks; d++) {
    for (const suit of SUITS) {
      for (let rank = ACE; rank <= KING; rank++) {
        cards.push({ id: `${cardCode({ rank, suit })}#${d}`, rank, suit });
      }
    }
  }
  for (let j = 0; j < printedJokers; j++) {
    cards.push({ id: `JK#${j}`, rank: JOKER_RANK, suit: null });
  }
  return cards;
}

/** Parses "10H", "QS#1" or "JK" into a Card. The "#n" copy suffix defaults to 0. */
export function parseCard(text: string): Card {
  const [code, copy = '0'] = text.trim().toUpperCase().split('#');
  if (code === 'JK') return { id: `JK#${copy}`, rank: JOKER_RANK, suit: null };
  const suit = code.slice(-1) as Suit;
  const rank = RANK_LABELS.indexOf(code.slice(0, -1));
  if (!SUITS.includes(suit) || rank < ACE) throw new Error(`Invalid card: ${text}`);
  return { id: `${code}#${copy}`, rank, suit };
}
