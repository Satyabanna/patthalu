import { customLayout, groupSelected, layoutHand, sortedArrangement, syncArrangement } from '../ui/src/game/hands';
import { LeastCountRules } from '../src/variants/LeastCount';
import { RummyRules } from '../src/variants/Rummy';
import { ids, table } from './helpers';

describe('player-made groups', () => {
  test('grouping moves the selected cards into a new group and drops emptied ones', () => {
    expect(groupSelected([['a', 'b'], ['c'], ['d', 'e']], ['c', 'e'])).toEqual([['a', 'b'], ['d'], ['c', 'e']]);
  });

  test('syncing drops cards that left and collects new cards in one trailing group', () => {
    expect(syncArrangement([['a', 'b'], ['c']], ['a', 'c', 'x', 'y'])).toEqual([['a'], ['c'], ['x', 'y']]);
    expect(syncArrangement([['a'], ['b']], ['a', 'b'])).toEqual([['a'], ['b']]);
  });

  test('Rummy labels each group by what it really is', () => {
    const state = table({ p1: '4H 5H 6H 7D 7C 7S QS KD 2C', p2: 'AS' });
    const layout = customLayout(new RummyRules(), state, 'p1', [ids('6H 4H 5H'), ids('7D 7C 7S'), ids('QS KD'), ids('2C')]);
    expect(layout.groups.map((g) => [g.label, g.cards.map((c) => c.id)])).toEqual([
      ['Pure sequence', ids('4H 5H 6H')],
      ['Set', ids('7S 7D 7C')],
      ['Invalid · 20', ids('QS KD')],
      ['Loose · 2', ids('2C')],
    ]);
  });

  test('a run with a joker of another suit still reads in run order', () => {
    const state = table({ p1: 'AH QH KD', p2: 'AS' }, { wildRank: 13 });
    const layout = customLayout(new RummyRules(), state, 'p1', [ids('AH QH KD')]);
    expect(layout.groups[0]).toMatchObject({ label: 'Impure sequence' });
    expect(layout.groups[0].cards.map((c) => c.id)).toEqual(ids('QH KD AH'));
  });

  test('Least Count marks a same-suit run of 3-4 as zero and counts everything else', () => {
    const state = table({ p1: '4H 5H 6H 7D 7C 2S', p2: 'AS' });
    const layout = customLayout(new LeastCountRules(), state, 'p1', [ids('4H 5H 6H'), ids('7D 7C'), ids('2S')]);
    expect(layout.groups.map((g) => g.label)).toEqual(['Zero run', '14 pts', '2 pts']);
    expect(layout.scoreValue).toBe('16');
  });

  test('Sort freezes the best grouping: same groups and labels as the automatic layout, loose stays loose', () => {
    const rules = new RummyRules();
    const state = table({ p1: '4H 5H 6H 7D 7C 7S QS KD 2C', p2: 'AS' });
    const sorted = sortedArrangement(rules, state, 'p1');
    const frozen = customLayout(rules, state, 'p1', sorted.groups, new Set(sorted.looseIds));
    const auto = layoutHand(rules, state, 'p1');
    expect(frozen.groups.map((g) => g.label)).toEqual(auto.groups.map((g) => g.label));
    expect(frozen.groups.some((g) => g.label.startsWith('Invalid'))).toBe(false);
    // After a draw the frozen groups stay put and the new card waits on its own.
    const later = table({ p1: '4H 5H 6H 7D 7C 7S QS KD 2C 9H', p2: 'AS' });
    const kept = customLayout(rules, later, 'p1', syncArrangement(sorted.groups, ids('4H 5H 6H 7D 7C 7S QS KD 2C 9H')), new Set(sorted.looseIds));
    expect(kept.groups.slice(0, -1).map((g) => g.label)).toEqual(auto.groups.map((g) => g.label));
    expect(kept.groups.at(-1)).toMatchObject({ label: 'Loose · 9' });
  });
});
