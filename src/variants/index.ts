import { LeastCountOptions, LeastCountRules } from './LeastCount';
import { RummyOptions, RummyRules } from './Rummy';
import { PokerOptions, PokerRules } from './Poker';
import { TeenPattiOptions, TeenPattiRules } from './TeenPatti';

/** Every playable variant. */
export const VARIANTS = {
  'least-count': (options?: Partial<LeastCountOptions>) => new LeastCountRules(options),
  'rummy-13': (options?: Partial<RummyOptions>) => new RummyRules(options),
  'teen-patti': (options?: Partial<TeenPattiOptions>) => new TeenPattiRules(options),
  holdem: (options?: Partial<PokerOptions>) => new PokerRules(options),
};

export type VariantId = keyof typeof VARIANTS;

export { LeastCountRules, PokerRules, RummyRules, TeenPattiRules };
