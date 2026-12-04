/**
 * Distilled strategy profiles: the offline "brain" used when the live LLM is unavailable.
 * Pure data. DistilledEngine turns these numbers into move weights, and IntelligentRandom
 * uses `selection` to pick among the best few so the bot stays sensible but unpredictable.
 */

export interface SelectionProfile {
  /** How many of the best-weighted moves stay in the draw. */
  topK: number;
  /** Chance for the 1st, 2nd, 3rd... best move, renormalised over the moves that qualify. */
  rankOdds: number[];
  /** A move whose weight trails the best by more than this is never picked. */
  maxRegret: number;
}

/** Moves that end the round and can backfire; the safety net avoids them unless nothing else is legal. */
export const RISKY_MOVE_TYPES: Record<string, readonly string[]> = {
  'least-count': ['show'],
  'rummy-13': ['declare'],
  'teen-patti': ['show', 'pack'],
  holdem: ['fold', 'allin'],
};

export const LEAST_COUNT_HEURISTICS = {
  // Tuned with `npm run simulate`: a regret of 6 lost to the basic bot; 2 keeps variety and wins.
  selection: { topK: 3, rankOdds: [0.7, 0.2, 0.1], maxRegret: 2 } satisfies SelectionProfile,

  /** Weight of a discard = points shed, with adjustments. High cards carry the most weight to go. */
  discard: {
    pointWeight: 1,
    /** Per extra card dumped together (e.g. a pair): fewer cards means fewer points later. */
    extraCardBonus: 2,
    /** Per card worth `feedValue` or less: it hands the next player a cheap pick-up. */
    lowCardFeedPenalty: 1.5,
    feedValue: 3,
  },

  /**
   * Weight of taking the discard = (average value of an unseen card) - (its value), plus a
   * bonus if it matches a rank you hold (so both go out together next turn). The stock is 0.
   */
  draw: {
    matchRankBonus: 2,
  },

  /** Show when your score is at most this. Index = number of opponents (last entry repeats). */
  show: {
    maxTotalByOpponents: [0, 4, 3, 3, 2, 2, 2, 2],
    /** Opponents holding this few cards have been shedding fast: tighten the limit by 1 each. */
    dangerHandSize: 2,
    /**
     * Patience: every this many of your own turns, accept a show 1 point higher (up to the rules'
     * limit). Long rounds mean everyone is stuck, so a middling hand is likelier to be lowest.
     */
    turnsPerExtraPoint: 6,
  },
};

export const RUMMY_HEURISTICS = {
  selection: { topK: 3, rankOdds: [0.75, 0.18, 0.07], maxRegret: 4 } satisfies SelectionProfile,

  /**
   * Links between loose cards: the raw material of future melds. Values are the keep-weight a
   * card earns per link with another ungrouped card.
   */
  links: {
    /** Same suit, ranks 1 apart (A-K counts, Ace high). */
    adjacent: 4,
    /** Same suit, ranks 2 apart (needs one card to become a sequence). */
    gapOne: 2,
    /** Same rank, different suit (needs one card to become a set). */
    sameRank: 3,
  },

  /** Weight of a discard = -(penalty left after it) - (links it would break), jokers never go. */
  discard: {
    penaltyWeight: 1,
    linkWeight: 1,
    jokerKeep: 1000,
  },

  /**
   * Weight of taking the discard = penalty improvement + links it makes. A pick-up that improves
   * the hand by less than `minImprovement` with no links reveals your plan for nothing.
   */
  draw: {
    improvementWeight: 1,
    linkWeight: 1,
    minImprovement: 4,
    uselessPickupWeight: -10,
    stockWeight: 0,
  },
};

/**
 * 3-card game (Teen Patti). Hand strength comes from the exact percentile table in
 * ThreeCardHands; these numbers turn it into betting decisions. Weights are expected chips per
 * unit of the current chaal cost.
 */
export const THREE_CARD_HEURISTICS = {
  selection: { topK: 3, rankOdds: [0.75, 0.2, 0.05], maxRegret: 0.5 } satisfies SelectionProfile,
  /** Bets made blind before looking (blind bets cost half, and hide your strength). */
  blindRounds: 2,
  /** While blind: chaal has weight 1; these are the alternatives' weights. */
  blind: { seeWeight: 0.6, raiseWeight: 0.3 },
  seen: {
    /** An opponent who looked and kept betting is assumed to hold at least this percentile. */
    seenRangeFloor: 0.5,
    /** Losing hands keep paying on later rounds: cost multiplier for staying in. */
    futureCostFactor: 4,
    /** Chance an opponent folds to a bet even when you are behind (bluff value). */
    foldEquity: 0.05,
    /** Extra value of raising when you are more likely than not to win. */
    raiseEdge: 1,
  },
};

/**
 * Texas Hold'em (rulebook pp. 22-28). Preflop plays from starting-hand tiers by position;
 * postflop weighs moves by expected chips (in big blinds) from a Monte Carlo equity estimate.
 */
export const POKER_HEURISTICS = {
  /** Preflop weights are 0-1 preferences; a little variety between raise and call. */
  preflopSelection: { topK: 2, rankOdds: [0.85, 0.15], maxRegret: 0.45 } satisfies SelectionProfile,
  /** Postflop weights are expected big blinds. */
  postflopSelection: { topK: 3, rankOdds: [0.75, 0.2, 0.05], maxRegret: 1 } satisfies SelectionProfile,
  /** Pre-flop starting hands by tier ('s' suited, 'o' offsuit, pairs bare). Anything else is tier 5. */
  preflopTiers: {
    1: ['AA', 'KK', 'QQ', 'JJ', 'AKs', 'AKo'],
    2: ['TT', '99', 'AQs', 'AQo', 'AJs', 'KQs'],
    3: ['88', '77', 'ATs', 'KJs', 'QJs', 'JTs', 'AJo', 'KQo'],
    4: ['66', '55', '44', '33', '22', 'A9s', 'A8s', 'A7s', 'A6s', 'A5s', 'A4s', 'A3s', 'A2s', 'KTs', 'QTs', 'T9s', '98s', '87s'],
  } as Record<number, string[]>,
  /** Worst tier you open-raise with, by seat position. Tighter early, looser late (p. 28). */
  openRaiseMaxTier: { early: 2, middle: 3, late: 4, blinds: 3 } as Record<'early' | 'middle' | 'late' | 'blinds', number>,
  /** Facing a raise: re-raise with tier <= threeBetMaxTier, call with tier <= callMaxTier, else fold. */
  facingRaise: { threeBetMaxTier: 1, callMaxTier: 2 },
  /** Heads-up ranges are much wider: the button opens almost anything and the big blind defends more. */
  headsUp: { buttonOpenMaxTier: 5, threeBetMaxTier: 1, callMaxTier: 4 },
  /** Open to this many big blinds (plus one per limper); 3-bet to this multiple of the raise. */
  sizing: { openBigBlinds: 3, threeBetMultiple: 3 },
  postflop: {
    /** Monte Carlo samples per decision. */
    samples: 300,
    /** Only call when equity beats the pot odds by this much (later streets cost more). */
    callMargin: 0.05,
    /** Chance a single opponent folds to a pot-sized bet (scaled down for smaller bets; divided among opponents). */
    foldEquity: 0.3,
    /** Someone who just bet folds to a re-raise far less often: fold equity is multiplied by this. */
    reraiseFoldFactor: 0.3,
    /** Facing a bet, only re-raise with at least this equity (after the range discount). */
    reraiseEquityAbove: 0.65,
    /** Preferred bet size as a fraction of the pot. */
    betSizePotFraction: 0.66,
    /**
     * Opponents who call a big bet, or bet into you, hold better than random hands. Equity is cut by
     * up to this fraction as the bet grows to pot size (and beyond, capped).
     */
    rangePenalty: 0.35,
  },
};
