import { HighlightSpan } from '../types';
import { resolveCurrency, SYMBOL_TO_CURRENCY } from './currencies';
import { resolveUnit } from './units';

export const FUNCTION_NAMES = new Set([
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
  'sum',
  'total',
  'avg',
  'average',
  'mean',
]);

export const KEYWORD_WORDS = new Set([
  'in',
  'to',
  'as',
  'of',
  'off',
  'on',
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
  'hex',
  'bin',
  'binary',
  'oct',
  'octal',
  'dec',
  'decimal',
  'today',
  'now',
  'tomorrow',
  'yesterday',
]);

export const CONSTANTS_SET = new Set(['pi', 'e', 'tau', 'phi']);

const MULTI_CHAR_CURRENCY_SYMBOLS = Object.keys(SYMBOL_TO_CURRENCY)
  .filter((s) => s.length > 1)
  .sort((a, b) => b.length - a.length);

const MULTI_CHAR_CURRENCY_FIRST_CHARS = new Set(MULTI_CHAR_CURRENCY_SYMBOLS.map((s) => s[0]));

const MULTI_CHAR_OP_FIRST_CHARS = new Set(['<', '>', '*']);

const SINGLE_CHAR_CURRENCY_SYMBOLS = new Set(
  Object.keys(SYMBOL_TO_CURRENCY).filter((s) => s.length === 1)
);

export function isSeparatorLine(raw: string): boolean {
  return /^\s*-{3,}\s*$/.test(raw);
}

export function isHelpCommand(raw: string): boolean {
  return /^\s*\/help\s*$/i.test(raw);
}

export function isUnitsCommand(raw: string): boolean {
  return /^\s*\/units\s*$/i.test(raw);
}

export function isCharCommand(raw: string): boolean {
  return /^\s*\/char\s*$/i.test(raw);
}

const HIGHLIGHT_CACHE = new Map<string, HighlightSpan[]>();
const MAX_HIGHLIGHT_CACHE = 512;

const RE_WS_STICKY = /\s+/y;
const RE_BASE_STICKY = /(?:0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+)/iy;
const RE_NUM_STICKY =
  /(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?!\d)(?:\.\d+)?|\d+(?:_\d+)*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/iy;
const RE_MULTI_WORD_UNIT_STICKY =
  /(?:fl\s+oz|fluid\s+ounces?|nautical\s+miles?|metric\s+tons?|sq\s+(?:cm|m|km|in|ft)|square\s+(?:centimet(?:er|re)s?|kilomet(?:er|re)s?|met(?:er|re)s?|inch(?:es)?|feet|foot)|met(?:er|re)s?\s+per\s+second|kilomet(?:er|re)s?\s+per\s+hour|miles?\s+per\s+hour)\b/iy;
const RE_SPEED_STICKY = /(?:km\/h|m\/s)\b/iy;
const RE_AREA_SUPER_STICKY = /(?:mm|cm|m|km|in|ft)²/iy;
const RE_WORD_STICKY = /[A-Za-z_\u03C0\u03C4\u03C6][A-Za-z0-9_]*/y;
const RE_ASSIGN_EQ_STICKY = /\s*=(?!=)/y;

function matchSticky(re: RegExp, str: string, index: number): RegExpExecArray | null {
  re.lastIndex = index;
  return re.exec(str);
}

/**
 * Produces a lossless array of HighlightSpans whose concatenated text equals `line` exactly.
 */
export function highlightLine(
  line: string,
  knownVariables: Set<string>,
  defaultCurrency = 'USD',
  knownVarsKey?: string
): HighlightSpan[] {
  if (line.length === 0) return [];

  let varsSig = knownVarsKey;
  if (varsSig === undefined) {
    if (knownVariables.size === 0) {
      varsSig = '';
    } else {
      let acc = '';
      for (const v of knownVariables) {
        acc = acc ? `${acc},${v}` : v;
      }
      varsSig = acc;
    }
  }
  const cacheKey = `${defaultCurrency}\0${varsSig}\0${line}`;
  const cached = HIGHLIGHT_CACHE.get(cacheKey);
  if (cached) return cached;

  const storeCache = (result: HighlightSpan[]): HighlightSpan[] => {
    if (HIGHLIGHT_CACHE.size >= MAX_HIGHLIGHT_CACHE) {
      const oldestKey = HIGHLIGHT_CACHE.keys().next().value;
      if (oldestKey !== undefined) HIGHLIGHT_CACHE.delete(oldestKey);
    }
    HIGHLIGHT_CACHE.set(cacheKey, result);
    return result;
  };

  if (isSeparatorLine(line)) {
    return storeCache([{ type: 'separator', text: line }]);
  }

  if (isHelpCommand(line) || isUnitsCommand(line) || isCharCommand(line)) {
    return storeCache([{ type: 'command', text: line }]);
  }

  if (/^\s*#/.test(line)) {
    return storeCache([{ type: 'heading', text: line }]);
  }

  if (/^\s*\/\//.test(line)) {
    return storeCache([{ type: 'comment', text: line }]);
  }

  const spans: HighlightSpan[] = [];
  const pushSpan = (type: HighlightSpan['type'], text: string, category?: string) => {
    if (!text) return;
    const prev = spans[spans.length - 1];
    if (prev && prev.type === type && prev.category === category) {
      prev.text += text;
    } else {
      spans.push(category ? { type, text, category } : { type, text });
    }
  };
  const pushUnit = (text: string) => pushSpan('unit', text, resolveUnit(text)?.category);

  // Detect inline comment start `//`
  const commentIdx = line.indexOf('//');
  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : '';

  let i = 0;

  // Detect leading `Label: ` (only if no `=` before `:`)
  const colonMatch = /^(\s*[A-Za-z][^=:]*:\s*)/.exec(codePart);
  if (colonMatch) {
    pushSpan('label', colonMatch[1]);
    i = colonMatch[1].length;
  }

  while (i < codePart.length) {
    const ch = codePart[i];

    // Whitespace
    if (/\s/.test(ch)) {
      const ws = matchSticky(RE_WS_STICKY, codePart, i)![0];
      pushSpan('text', ws);
      i += ws.length;
      continue;
    }

    // Multi-char currency symbols (CA$, HK$, CN¥, etc.)
    if (MULTI_CHAR_CURRENCY_FIRST_CHARS.has(ch)) {
      let matchedCurrSym = '';
      for (const sym of MULTI_CHAR_CURRENCY_SYMBOLS) {
        if (codePart.startsWith(sym, i)) {
          matchedCurrSym = sym;
          break;
        }
      }
      if (matchedCurrSym) {
        pushSpan('currency', matchedCurrSym);
        i += matchedCurrSym.length;
        continue;
      }
    }

    // Single-char currency symbols ($, €, £, ¥, ₿, etc.)
    if (SINGLE_CHAR_CURRENCY_SYMBOLS.has(ch)) {
      pushSpan('currency', ch);
      i += 1;
      continue;
    }

    // Hex / Binary / Octal literals
    if (ch === '0' && i + 1 < codePart.length) {
      const baseMatch = matchSticky(RE_BASE_STICKY, codePart, i);
      if (baseMatch) {
        pushSpan('number', baseMatch[0]);
        i += baseMatch[0].length;
        continue;
      }
    }

    // Decimal / scientific numbers (with optional thousands commas `2,800.50` or spaces `4 200.50`)
    const numMatch = matchSticky(RE_NUM_STICKY, codePart, i);
    if (numMatch) {
      pushSpan('number', numMatch[0]);
      i += numMatch[0].length;
      continue;
    }

    // Degree + temp symbols °C, °F, °
    if (ch === '°') {
      if (
        codePart.startsWith('°C', i) ||
        codePart.startsWith('°c', i) ||
        codePart.startsWith('°F', i) ||
        codePart.startsWith('°f', i)
      ) {
        pushUnit(codePart.slice(i, i + 2));
        i += 2;
        continue;
      }
      pushUnit('°');
      i += 1;
      continue;
    }

    // Multi-char operators
    if (
      MULTI_CHAR_OP_FIRST_CHARS.has(ch) &&
      (codePart.startsWith('<<', i) || codePart.startsWith('>>', i) || codePart.startsWith('**', i))
    ) {
      pushSpan('operator', codePart.slice(i, i + 2));
      i += 2;
      continue;
    }

    // √ and ∛ prefix roots
    if (ch === '√' || ch === '∛') {
      pushSpan('function', ch);
      i += 1;
      continue;
    }

    // Superscript powers ², ³ and permille ‰
    if (ch === '²' || ch === '³' || ch === '‰') {
      pushSpan('operator', ch);
      i += 1;
      continue;
    }

    // Single-char operators
    if ('+-*×/÷^%!&|~='.includes(ch) || ch === '−' || ch === '⊕') {
      pushSpan('operator', ch);
      i += 1;
      continue;
    }

    // Parentheses & comma
    if ('(),'.includes(ch)) {
      pushSpan('paren', ch);
      i += 1;
      continue;
    }

    // Multi-word unit phrases (`fl oz`, `sq cm`, `square feet`, `nautical miles`, `metric tons`, `miles per hour`, etc.)
    const multiWordUnitMatch = matchSticky(RE_MULTI_WORD_UNIT_STICKY, codePart, i);
    if (multiWordUnitMatch) {
      const normalizedKey = multiWordUnitMatch[0].replace(/\s+/g, ' ');
      pushSpan('unit', multiWordUnitMatch[0], resolveUnit(normalizedKey)?.category);
      i += multiWordUnitMatch[0].length;
      continue;
    }

    // Identifiers / words (including π, τ, φ, m², km/h)
    const speedMatch = matchSticky(RE_SPEED_STICKY, codePart, i);
    if (speedMatch) {
      pushUnit(speedMatch[0]);
      i += speedMatch[0].length;
      continue;
    }

    // Area superscript units (mm², cm², m², km², in², ft²) before general identifiers
    const areaSuperMatch = matchSticky(RE_AREA_SUPER_STICKY, codePart, i);
    if (areaSuperMatch) {
      pushUnit(areaSuperMatch[0]);
      i += areaSuperMatch[0].length;
      continue;
    }

    const wordMatch = matchSticky(RE_WORD_STICKY, codePart, i);
    if (wordMatch) {
      const word = wordMatch[0];
      const lower = word.toLowerCase();

      // Check if assignment target `varName =`
      if (matchSticky(RE_ASSIGN_EQ_STICKY, codePart, i + word.length)) {
        pushSpan('variable', word);
      } else if (lower === 'ans' || lower === 'prev') {
        pushSpan('ans', word);
      } else if (/^ans\d+$/i.test(word) || knownVariables.has(word) || knownVariables.has(lower)) {
        pushSpan('variable', word);
      } else if (FUNCTION_NAMES.has(lower)) {
        pushSpan('function', word);
      } else if (CONSTANTS_SET.has(lower) || word === 'π' || word === 'τ' || word === 'φ') {
        pushSpan('number', word);
      } else if (resolveCurrency(word, defaultCurrency)) {
        pushSpan('currency', word);
      } else if (KEYWORD_WORDS.has(lower)) {
        pushSpan('keyword', word);
      } else if (resolveUnit(word)) {
        pushUnit(word);
      } else {
        pushSpan('text', word);
      }
      i += word.length;
      continue;
    }

    // Quotes used as ft/in units after numbers
    if (ch === '"' || ch === "'") {
      pushUnit(ch);
      i += 1;
      continue;
    }

    pushSpan('text', ch);
    i += 1;
  }

  if (commentPart) {
    pushSpan('comment', commentPart);
  }

  return storeCache(spans);
}
