import { describe, expect, it } from 'vitest';
import { filterBySearchTerms } from './searchFilter';

describe('filterBySearchTerms', () => {
  const items = [
    { id: 'sek', text: 'sek swedish krona kr' },
    { id: 'eur', text: 'eur euro €' },
    { id: 'km', text: 'km kilometer length' },
  ];

  it('returns the original array when query is empty or whitespace', () => {
    expect(filterBySearchTerms(items, '', (i) => i.text)).toBe(items);
    expect(filterBySearchTerms(items, '   \t ', (i) => i.text)).toBe(items);
  });

  it('matches all whitespace-separated terms case-insensitively', () => {
    expect(filterBySearchTerms(items, 'SWEDISH kr', (i) => i.text).map((i) => i.id)).toEqual([
      'sek',
    ]);
    expect(filterBySearchTerms(items, 'euro €', (i) => i.text).map((i) => i.id)).toEqual(['eur']);
    expect(filterBySearchTerms(items, 'sek euro', (i) => i.text)).toEqual([]);
  });
});
