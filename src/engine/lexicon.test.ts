import { describe, expect, it } from 'vitest';
import {
  AGGREGATE_FUNCTIONS,
  ASCII_CONSTANTS,
  CALLABLE_FUNCTIONS,
  matchCurrencySymbol,
  matchSticky,
  RE_NUM_STICKY,
  RE_WORD_STICKY,
} from './lexicon';
import { CONSTANTS_SET, FUNCTION_NAMES, KEYWORD_WORDS } from './tokenizer';

describe('shared math engine lexicon', () => {
  it('maintains expected function, aggregate, constant, and keyword set sizes', () => {
    expect(CALLABLE_FUNCTIONS.size).toBe(37);
    expect(AGGREGATE_FUNCTIONS.size).toBe(5);
    expect(FUNCTION_NAMES.size).toBe(42);
    expect(CONSTANTS_SET).toEqual(ASCII_CONSTANTS);
    expect(KEYWORD_WORDS.has('in')).toBe(true);
    expect(KEYWORD_WORDS.has('modulo')).toBe(true);
    expect(KEYWORD_WORDS.has('tomorrow')).toBe(true);
  });

  it('matches multi-char currency symbols longest-first and single-char symbols cleanly', () => {
    expect(matchCurrencySymbol('CA$120', 0)).toBe('CA$');
    expect(matchCurrencySymbol('CN¥50', 0)).toBe('CN¥');
    expect(matchCurrencySymbol('price $42', 6)).toBe('$');
    expect(matchCurrencySymbol('€99', 0)).toBe('€');
    expect(matchCurrencySymbol('abc', 0)).toBeNull();
    expect(matchCurrencySymbol('', 0)).toBeNull();
  });

  it('anchors sticky regexes strictly at the requested index', () => {
    expect(matchSticky(RE_NUM_STICKY, 'abc 1,234.50', 4)?.[0]).toBe('1,234.50');
    expect(matchSticky(RE_NUM_STICKY, 'abc 1,234.50', 0)).toBeNull();
    expect(matchSticky(RE_WORD_STICKY, '2 * π', 4)?.[0]).toBe('π');
  });
});
