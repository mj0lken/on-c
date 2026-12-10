import { SYMBOL_TO_CURRENCY } from './currencies';

/** 37 callable mathematical functions supported by the parser and highlighted as functions. */
export const CALLABLE_FUNCTIONS: ReadonlySet<string> = new Set([
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'arcsin',
  'arccos',
  'arctan',
  'atan2',
  'sinh',
  'cosh',
  'tanh',
  'sqrt',
  'cbrt',
  'root',
  'abs',
  'sign',
  'exp',
  'pow',
  'ln',
  'log',
  'log10',
  'log2',
  'round',
  'floor',
  'ceil',
  'trunc',
  'fact',
  'gcd',
  'lcm',
  'ncr',
  'choose',
  'npr',
  'min',
  'max',
  'clamp',
]);

/** 5 section-block aggregate keywords (`sum`, `total`, `avg`, `average`, `mean`). */
export const AGGREGATE_FUNCTIONS: ReadonlySet<string> = new Set([
  'sum',
  'total',
  'avg',
  'average',
  'mean',
]);

export const REF_KEYWORDS: ReadonlySet<string> = new Set(['ans', 'prev']);

export const ASCII_CONSTANTS: ReadonlySet<string> = new Set(['pi', 'e', 'tau', 'phi']);

export const GREEK_CONSTANTS: ReadonlySet<string> = new Set(['π', 'τ', 'φ']);

export const PREPOSITION_KEYWORDS: ReadonlySet<string> = new Set([
  'in',
  'to',
  'as',
  'of',
  'off',
  'on',
]);

export const OPERATOR_KEYWORDS: ReadonlySet<string> = new Set([
  'plus',
  'and',
  'with',
  'minus',
  'subtract',
  'without',
  'times',
  'mul',
  'over',
  'mod',
  'modulo',
  'xor',
]);

export const BASE_KEYWORDS: ReadonlySet<string> = new Set([
  'hex',
  'bin',
  'binary',
  'oct',
  'octal',
  'dec',
  'decimal',
]);

export const PARSER_EXTRA_KEYWORDS: ReadonlySet<string> = new Set([
  'hexadecimal',
  'percent',
  'percentage',
  '__as_pct_of__',
]);

export const DATE_KEYWORDS: ReadonlySet<string> = new Set([
  'today',
  'now',
  'tomorrow',
  'yesterday',
]);

export const MULTI_CHAR_CURRENCY_SYMBOLS: readonly string[] = Object.keys(SYMBOL_TO_CURRENCY)
  .filter((s) => s.length > 1)
  .sort((a, b) => b.length - a.length);

export const MULTI_CHAR_CURRENCY_FIRST_CHARS: ReadonlySet<string> = new Set(
  MULTI_CHAR_CURRENCY_SYMBOLS.map((s) => s[0])
);

export const SINGLE_CHAR_CURRENCY_SYMBOLS: ReadonlySet<string> = new Set(
  Object.keys(SYMBOL_TO_CURRENCY).filter((s) => s.length === 1)
);

/** Matches the longest known currency symbol at `index` in `text`, or returns `null`. */
export function matchCurrencySymbol(text: string, index: number): string | null {
  const ch = text[index];
  if (!ch) return null;
  if (MULTI_CHAR_CURRENCY_FIRST_CHARS.has(ch)) {
    for (const sym of MULTI_CHAR_CURRENCY_SYMBOLS) {
      if (text.startsWith(sym, index)) {
        return sym;
      }
    }
  }
  if (SINGLE_CHAR_CURRENCY_SYMBOLS.has(ch)) {
    return ch;
  }
  return null;
}

export const RE_WS_STICKY = /\s+/y;
export const RE_NUM_STICKY =
  /(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?!\d)(?:\.\d+)?|\d+(?:_\d+)*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/iy;
export const RE_AREA_SUPER_STICKY = /(?:mm|cm|m|km|in|ft)²/iy;
export const RE_WORD_STICKY = /[A-Za-z_\u03C0\u03C4\u03C6][A-Za-z0-9_]*/y;

export function matchSticky(re: RegExp, str: string, index: number): RegExpExecArray | null {
  re.lastIndex = index;
  return re.exec(str);
}
