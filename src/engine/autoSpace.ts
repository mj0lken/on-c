import { resolveCurrency } from './currencies';
import { resolveUnit } from './units';

export interface AutoSpaceResult {
  text: string;
  caret: number;
  changed: boolean;
}

const COMPACT_MAGNITUDE_SUFFIXES = new Set(['k', 'M']);

/**
 * Automatically inserts a single space between a numeric literal and an attached
 * currency code or unit (e.g. `25EUR` -> `25 EUR`, `20cm` -> `20 cm`, `100m ` -> `100 m `)
 * when the user inserts text, keeping input text and highlight spans 1:1 aligned.
 *
 * Rules designed to never fight the user:
 * - Only runs on insertion (`nextText.length > prevText.length`), never on Backspace/Delete.
 * - Skips headings (`#`), comments (`//`), slash commands (`/`), and `Label:` prefixes.
 * - Preserves base literals (`0x`, `0b`, `0o`), scientific notation (`1e5`), and compact
 *   magnitudes (`5k`, `2.5M`).
 * - Single-letter units (`m`, `g`, `s`, `h`, `c`, `f`, etc.) only auto-space once followed
 *   by a delimiter (space/operator/paren) so multi-letter codes like `25sek` or `25cm`
 *   never jump prematurely mid-word.
 */
export function autoSpaceExpression(
  prevText: string,
  nextText: string,
  caret: number,
  defaultCurrency = 'USD'
): AutoSpaceResult {
  if (nextText.length <= prevText.length) {
    return { text: nextText, caret, changed: false };
  }

  if (/^\s*(?:#|\/\/|\/)/.test(nextText)) {
    return { text: nextText, caret, changed: false };
  }

  const commentIdx = nextText.indexOf('//');
  const codeEnd = commentIdx >= 0 ? commentIdx : nextText.length;

  let i = 0;
  const colonMatch = /^(\s*[A-Za-z][^=:]*:\s*)/.exec(nextText.slice(0, codeEnd));
  if (colonMatch) {
    i = colonMatch[1].length;
  }

  const insertPositions: number[] = [];

  while (i < codeEnd) {
    const rest = nextText.slice(i, codeEnd);

    if (/\s/.test(rest[0])) {
      i += 1;
      continue;
    }

    // Preserve hex / binary / octal literals even while mid-typing (`0x`, `0b`, `0o`)
    const baseMatch = /^(?:0x[0-9a-fA-F_]*|0b[01_]*|0o[0-7_]*)/i.exec(rest);
    if (baseMatch) {
      i += baseMatch[0].length;
      continue;
    }

    // Skip identifiers / variables (protects `ans1`, `x2m`, `v2gb`, etc.)
    const identMatch = /^[A-Za-z_\u03C0\u03C4\u03C6][A-Za-z0-9_]*/.exec(rest);
    if (identMatch) {
      i += identMatch[0].length;
      continue;
    }

    // Match standalone numeric literal
    const numMatch =
      /^(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?!\d)(?:\.\d+)?|\d+(?:_\d+)*(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/i.exec(
        rest
      );
    if (numMatch) {
      const numEnd = i + numMatch[0].length;
      const afterNum = nextText.slice(numEnd, codeEnd);

      const unitOrCurrMatch =
        /^(?:(?:mm|cm|m|km|in|ft)²|(?:cm|m|km|in|ft)2(?![A-Za-z0-9_])|km\/h(?![A-Za-z0-9_])|m\/s(?![A-Za-z0-9_])|[A-Za-z]+)/i.exec(
          afterNum
        );

      if (unitOrCurrMatch) {
        const word = unitOrCurrMatch[0];
        const charAfterWord = nextText[numEnd + word.length];
        const attachedToDigitOrUnderscore =
          charAfterWord !== undefined && /[0-9_]/.test(charAfterWord);

        if (!attachedToDigitOrUnderscore && !COMPACT_MAGNITUDE_SUFFIXES.has(word)) {
          const isCurr = resolveCurrency(word, defaultCurrency) !== null;
          const isUnit = resolveUnit(word) !== null;
          if (isCurr || isUnit) {
            const isTerminated =
              charAfterWord !== undefined && /[\s+\-*/^%(),]/.test(charAfterWord);
            if (word.length >= 2 || isTerminated) {
              insertPositions.push(numEnd);
            }
          }
        }
        i = numEnd + word.length;
        continue;
      }

      i = numEnd;
      continue;
    }

    i += 1;
  }

  if (insertPositions.length === 0) {
    return { text: nextText, caret, changed: false };
  }

  let out = '';
  let last = 0;
  let adjustedCaret = caret;
  for (const pos of insertPositions) {
    out += nextText.slice(last, pos) + ' ';
    last = pos;
    if (pos < caret) {
      adjustedCaret += 1;
    }
  }
  out += nextText.slice(last);

  return { text: out, caret: adjustedCaret, changed: true };
}

const BUILTIN_OPERAND_WORDS = new Set([
  'ans',
  'prev',
  'sum',
  'total',
  'avg',
  'average',
  'mean',
  'pi',
  'e',
  'tau',
  'phi',
]);

const NON_ADD_KEYWORDS = new Set([
  'in',
  'to',
  'as',
  'of',
  'off',
  'on',
  'plus',
  'minus',
  'times',
  'mul',
  'over',
  'mod',
  'modulo',
  'and',
  'or',
  'xor',
  'from',
  'since',
  'until',
  'before',
  'after',
  'sqrt',
  'cbrt',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'ln',
  'log',
  'log2',
  'log10',
  'abs',
  'round',
  'floor',
  'ceil',
  'exp',
  'fact',
]);

function endsWithMathOperand(
  before: string,
  knownVars: ReadonlySet<string>,
  defaultCurrency: string
): boolean {
  if (/^\s*#/.test(before) || before.includes('//')) return false;

  const trimmed = before.trimEnd();
  if (trimmed.length === 0) return false;

  // Ends with digit, closing paren, percent, degree, or superscript exponent (², ³)
  if (/[0-9)%°²³]$/.test(trimmed)) return true;

  // Ends with a known variable, auto-var (`ansN`), built-in constant, currency, or unit
  const wordMatch = /([A-Za-z_\u03C0\u03C4\u03C6][A-Za-z0-9_]*)$/.exec(trimmed);
  if (!wordMatch) return false;
  const word = wordMatch[1];
  const low = word.toLowerCase();

  if (NON_ADD_KEYWORDS.has(low)) return false;
  if (BUILTIN_OPERAND_WORDS.has(low) || /^ans\d+$/i.test(low)) return true;
  if (knownVars.has(low) || knownVars.has(word)) return true;
  if (resolveCurrency(word, defaultCurrency) !== null) return true;
  if (resolveUnit(word) !== null) return true;

  return false;
}

/**
 * Formats the snippet inserted when clicking an answer chip to reference it.
 * Auto-inserts ` + ` when the cursor immediately follows an existing operand
 * (e.g. clicking `ans3` then `ans2` produces `ans3 + ans2`), while staying bare
 * after operators (`* `, `- `, `(`), keywords (`10% of `), labels (`Total: `),
 * headings, comments, or natural-language prose prefixes.
 */
export function buildAnswerInsertText(
  before: string,
  after: string,
  varToken: string,
  knownVars: ReadonlySet<string> = new Set(),
  defaultCurrency = 'USD'
): string {
  const needsTrailingSpace = after.length > 0 && /^[A-Za-z0-9_$]/.test(after);
  const trailing = needsTrailingSpace ? ' ' : '';

  if (endsWithMathOperand(before, knownVars, defaultCurrency)) {
    const prefix = /\s$/.test(before) ? '+ ' : ' + ';
    return `${prefix}${varToken}${trailing}`;
  }

  const needsLeadingSpace = before.length > 0 && /[A-Za-z0-9_%°$'"]$/.test(before);
  return `${needsLeadingSpace ? ' ' : ''}${varToken}${trailing}`;
}
