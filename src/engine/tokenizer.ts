import type { HighlightSpan } from '../types';
import { resolveCurrency } from './currencies';
import {
  AGGREGATE_FUNCTIONS,
  ASCII_CONSTANTS,
  BASE_KEYWORDS,
  CALLABLE_FUNCTIONS,
  DATE_KEYWORDS,
  GREEK_CONSTANTS,
  matchCurrencySymbol,
  matchSticky,
  OPERATOR_KEYWORDS,
  PREPOSITION_KEYWORDS,
  RE_AREA_SUPER_STICKY,
  RE_NUM_STICKY,
  RE_WORD_STICKY,
  RE_WS_STICKY,
} from './lexicon';
import { resolveUnit } from './units';

export const FUNCTION_NAMES = new Set([...CALLABLE_FUNCTIONS, ...AGGREGATE_FUNCTIONS]);

export const KEYWORD_WORDS = new Set([
  ...PREPOSITION_KEYWORDS,
  ...OPERATOR_KEYWORDS,
  ...BASE_KEYWORDS,
  ...DATE_KEYWORDS,
]);

export const CONSTANTS_SET = new Set(ASCII_CONSTANTS);

const MULTI_CHAR_OP_FIRST_CHARS = new Set(['<', '>', '*']);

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

interface HighlightVarDep {
  word: string;
  lower: string;
  matched: boolean;
}

interface HighlightCacheVariant {
  spans: HighlightSpan[];
  deps: HighlightVarDep[];
}

const HIGHLIGHT_CACHE = new Map<string, HighlightCacheVariant[]>();
const MAX_HIGHLIGHT_CACHE = 4096;
const MAX_HIGHLIGHT_VARIANTS_PER_LINE = 8;

const RE_BASE_STICKY = /(?:0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+)/iy;
const RE_MULTI_WORD_UNIT_STICKY =
  /(?:fl\s+oz|fluid\s+ounces?|nautical\s+miles?|metric\s+tons?|sq\s+(?:cm|m|km|in|ft)|square\s+(?:centimet(?:er|re)s?|kilomet(?:er|re)s?|met(?:er|re)s?|inch(?:es)?|feet|foot)|met(?:er|re)s?\s+per\s+second|kilomet(?:er|re)s?\s+per\s+hour|miles?\s+per\s+hour)\b/iy;
const RE_SPEED_STICKY = /(?:km\/h|m\/s)\b/iy;
const RE_ASSIGN_EQ_STICKY = /\s*=(?!=)/y;

/**
 * Produces a lossless array of HighlightSpans whose concatenated text equals `line` exactly.
 */
export function highlightLine(
  line: string,
  knownVariables: Set<string>,
  defaultCurrency = 'USD',
  _knownVarsKey?: string
): HighlightSpan[] {
  if (line.length === 0) return [];

  const isKnownVar = (word: string, lower: string): boolean =>
    knownVariables.has(lower) || (word !== lower && knownVariables.has(word));

  const cacheKey = `${defaultCurrency}\0${line}`;
  const bucket = HIGHLIGHT_CACHE.get(cacheKey);
  if (bucket) {
    for (let vIdx = 0; vIdx < bucket.length; vIdx++) {
      const variant = bucket[vIdx];
      let allMatch = true;
      for (let dIdx = 0; dIdx < variant.deps.length; dIdx++) {
        const dep = variant.deps[dIdx];
        if (isKnownVar(dep.word, dep.lower) !== dep.matched) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        HIGHLIGHT_CACHE.delete(cacheKey);
        HIGHLIGHT_CACHE.set(cacheKey, bucket);
        if (vIdx > 0) {
          bucket.splice(vIdx, 1);
          bucket.unshift(variant);
        }
        return variant.spans;
      }
    }
  }

  const storeCache = (result: HighlightSpan[], deps: HighlightVarDep[]): HighlightSpan[] => {
    const entry: HighlightCacheVariant = { spans: result, deps };
    if (bucket) {
      HIGHLIGHT_CACHE.delete(cacheKey);
      HIGHLIGHT_CACHE.set(cacheKey, bucket);
      bucket.unshift(entry);
      if (bucket.length > MAX_HIGHLIGHT_VARIANTS_PER_LINE) {
        bucket.pop();
      }
    } else {
      if (HIGHLIGHT_CACHE.size >= MAX_HIGHLIGHT_CACHE) {
        const oldestKey = HIGHLIGHT_CACHE.keys().next().value;
        if (oldestKey !== undefined) HIGHLIGHT_CACHE.delete(oldestKey);
      }
      HIGHLIGHT_CACHE.set(cacheKey, [entry]);
    }
    return result;
  };

  if (isSeparatorLine(line)) {
    return storeCache([{ type: 'separator', text: line }], []);
  }

  if (isHelpCommand(line) || isUnitsCommand(line) || isCharCommand(line)) {
    return storeCache([{ type: 'command', text: line }], []);
  }

  if (/^\s*#/.test(line)) {
    return storeCache([{ type: 'heading', text: line }], []);
  }

  if (/^\s*\/\//.test(line)) {
    return storeCache([{ type: 'comment', text: line }], []);
  }

  const deps: HighlightVarDep[] = [];
  const seenDepWords = new Set<string>();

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

    // Currency symbols (CA$, HK$, CN¥, $, €, £, ¥, ₿, etc.)
    const matchedCurrSym = matchCurrencySymbol(codePart, i);
    if (matchedCurrSym) {
      pushSpan('currency', matchedCurrSym);
      i += matchedCurrSym.length;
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
      } else if (/^ans\d+$/i.test(word)) {
        pushSpan('variable', word);
      } else {
        const matched = isKnownVar(word, lower);
        if (!seenDepWords.has(word)) {
          seenDepWords.add(word);
          deps.push({ word, lower, matched });
        }
        if (matched) {
          pushSpan('variable', word);
        } else if (FUNCTION_NAMES.has(lower)) {
          pushSpan('function', word);
        } else if (CONSTANTS_SET.has(lower) || GREEK_CONSTANTS.has(word)) {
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

  return storeCache(spans, deps);
}
