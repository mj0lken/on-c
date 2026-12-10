import {
  CalcValue,
  CalculatorSettings,
  EvaluatedRow,
  SheetRow,
  ThousandsSeparator,
} from '../types';
import { convertCurrency, CURRENCIES, resolveCurrency } from './currencies';
import { evaluateExpressionString, FutureReferenceError } from './parser';
import { highlightLine, isCharCommand, isHelpCommand, isSeparatorLine, isUnitsCommand } from './tokenizer';
import { resolveUnit, UNITS_BY_ID } from './units';

const RESERVED_VAR_NAMES = new Set([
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
  'in',
  'to',
  'as',
  'of',
  'off',
  'on',
  'today',
  'now',
  'tomorrow',
  'yesterday',
]);

function applyThousands(intPart: string, sep: ThousandsSeparator): string {
  if (sep === 'none') return intPart;
  const char = sep === 'space' ? ' ' : ',';
  const sign = intPart.startsWith('-') ? '-' : '';
  const digits = sign ? intPart.slice(1) : intPart;
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, char);
  return sign + grouped;
}

export function formatNumberRaw(
  value: number,
  maxDecimals: number,
  sep: ThousandsSeparator,
  minDecimals = 0
): string {
  if (!Number.isFinite(value)) return '';
  if (Object.is(value, -0) || Math.abs(value) < 1e-12) value = 0;

  const abs = Math.abs(value);
  if (abs > 0 && (abs >= 1e15 || abs < 1e-7)) {
    return value.toExponential(Math.min(maxDecimals, 6)).replace(/\.?0+e/, 'e');
  }

  const fixed = value.toFixed(Math.max(0, Math.min(10, maxDecimals)));
  const [rawInt, rawFrac = ''] = fixed.split('.');
  const intFormatted = applyThousands(rawInt, sep);

  if (maxDecimals === 0) return intFormatted;

  let trimmedFrac = rawFrac.replace(/0+$/, '');
  while (trimmedFrac.length < minDecimals) {
    trimmedFrac += '0';
  }

  return trimmedFrac.length > 0 ? `${intFormatted}.${trimmedFrac}` : intFormatted;
}

function formatValueWithUnit(val: CalcValue, numStr: string, sign = ''): string {
  if (val.kind === 'currency' && val.currency) {
    const info = CURRENCIES[val.currency];
    if (!info) return `${sign}${numStr} ${val.currency}`;
    if (info.symbolPosition === 'prefix') return `${sign}${info.symbol}${numStr}`;
    if (info.symbolPosition === 'suffix') return `${sign}${numStr} ${info.symbol}`;
    return `${sign}${numStr} ${info.code}`;
  }

  if (val.kind === 'unit' && val.unit) {
    const uDef = UNITS_BY_ID[val.unit];
    if (!uDef) return `${sign}${numStr} ${val.unit}`;
    if (uDef.symbol === '°') return `${sign}${numStr}°`;
    return `${sign}${numStr} ${uDef.symbol}`;
  }

  return `${sign}${numStr}`;
}

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const DATE_ONLY_FORMATTER = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export function formatCalcValue(val: CalcValue, settings: CalculatorSettings): string {
  if (val.displayBase && val.displayBase !== 'dec') {
    const n = Math.trunc(val.amount);
    const sign = n < 0 ? '-' : '';
    const abs = Math.abs(n);
    if (val.displayBase === 'hex') return `${sign}0x${abs.toString(16).toUpperCase()}`;
    if (val.displayBase === 'bin') return `${sign}0b${abs.toString(2)}`;
    if (val.displayBase === 'oct') return `${sign}0o${abs.toString(8)}`;
  }

  if (val.kind === 'date') {
    const d = new Date(val.amount);
    const hasTime = d.getHours() !== 12 || d.getMinutes() !== 0;
    return hasTime ? DATE_TIME_FORMATTER.format(d) : DATE_ONLY_FORMATTER.format(d);
  }

  if (val.kind === 'percent') {
    return `${formatNumberRaw(val.amount, settings.precision, settings.thousandsSeparator)}%`;
  }

  if (val.kind === 'currency' && val.currency) {
    const info = CURRENCIES[val.currency];
    const isInt = Math.abs(val.amount - Math.round(val.amount)) < 1e-9;
    const defaultDec = info?.decimals ?? 2;
    const maxDec = Math.max(defaultDec, settings.precision);
    const minDec = isInt ? 0 : Math.min(2, defaultDec);

    const sign = val.amount < 0 ? '-' : '';
    const numStr = formatNumberRaw(
      Math.abs(val.amount),
      maxDec,
      settings.thousandsSeparator,
      minDec
    );

    return formatValueWithUnit(val, numStr, sign);
  }

  if (val.kind === 'unit' && val.unit) {
    const numStr = formatNumberRaw(val.amount, settings.precision, settings.thousandsSeparator);
    return formatValueWithUnit(val, numStr);
  }

  return formatNumberRaw(val.amount, settings.precision, settings.thousandsSeparator);
}

/**
 * Purely visual compact representation for answers that don't fit cleanly in the
 * current answer column (e.g. `67 444 405 513.93 SEK` -> `67.44B SEK` -> `67.4B SEK` -> `67B SEK`).
 * When `maxChars` is provided, progressively reduces decimals to fit cleanly within the budget.
 * Calculations, exports, hover tooltips, and clipboard copy always retain full precision.
 */
export function formatCompactCalcValue(
  val: CalcValue,
  settings: CalculatorSettings,
  maxChars?: number
): string | null {
  if (val.displayBase && val.displayBase !== 'dec') return null;
  if (val.kind === 'date' || val.kind === 'percent') return null;

  const abs = Math.abs(val.amount);
  if (!Number.isFinite(abs) || abs >= 1e15) return null;

  const sign = val.amount < 0 ? '-' : '';

  if (abs >= 1_000) {
    let divisor = 1e3;
    let suffix = 'K';
    if (abs >= 1e12) {
      divisor = 1e12;
      suffix = 'T';
    } else if (abs >= 1e9) {
      divisor = 1e9;
      suffix = 'B';
    } else if (abs >= 1e6) {
      divisor = 1e6;
      suffix = 'M';
    }

    const scaled = abs / divisor;
    const startDec = Math.min(2, Math.max(0, settings.precision));
    let best = formatValueWithUnit(val, formatNumberRaw(scaled, startDec, 'none', 0) + suffix, sign);
    if (maxChars === undefined || best.length <= maxChars) return best;

    for (let dec = startDec - 1; dec >= 0; dec -= 1) {
      best = formatValueWithUnit(val, formatNumberRaw(scaled, dec, 'none', 0) + suffix, sign);
      if (best.length <= maxChars) return best;
    }
    return best;
  }

  // Smaller numbers (< 1000): only compact decimals if a tight maxChars budget is explicitly requested
  if (maxChars === undefined) return null;
  for (let dec = Math.min(2, settings.precision); dec >= 0; dec -= 1) {
    const candidate = formatValueWithUnit(val, formatNumberRaw(abs, dec, 'none', 0), sign);
    if (candidate.length <= maxChars) return candidate;
  }
  return formatValueWithUnit(val, formatNumberRaw(abs, 0, 'none', 0), sign);
}

function stripInlineComment(line: string): string {
  const idx = line.indexOf('//');
  return idx >= 0 ? line.slice(0, idx) : line;
}

function extractAssignmentOrLabel(codePart: string): {
  assignedVar?: string;
  exprText: string;
} {
  // Check assignment: `varName = expression`
  const assignMatch = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)\s*(.+)$/.exec(codePart);
  if (assignMatch) {
    const candidate = assignMatch[1];
    if (!RESERVED_VAR_NAMES.has(candidate.toLowerCase()) && !/^ans\d+$/i.test(candidate)) {
      return { assignedVar: candidate, exprText: assignMatch[2] };
    }
  }

  // Check Numi label prefix: `Flight ticket: $420`
  const labelMatch = /^\s*[A-Za-z][^=:]*:\s*(.+)$/.exec(codePart);
  if (labelMatch) {
    return { exprText: labelMatch[1] };
  }

  return { exprText: codePart };
}

export function evaluateSheet(
  rows: SheetRow[],
  settings: CalculatorSettings,
  rates: Record<string, number>,
  now?: Date
): EvaluatedRow[] {
  // Pre-collect row-defined variables (`autoVar` and `assignedVar`) with their first/last defining
  // row indices so we can strictly block backward/forward references in O(1) per variable.
  const firstDefRowByVar = new Map<string, number>();
  const lastDefRowByVar = new Map<string, number>();
  const registerRowVar = (name: string, rowIdx: number) => {
    const key = name.toLowerCase();
    if (!firstDefRowByVar.has(key)) {
      firstDefRowByVar.set(key, rowIdx);
    }
    lastDefRowByVar.set(key, rowIdx);
  };

  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    if (r.autoVar) {
      registerRowVar(r.autoVar, idx);
    }
    const clean = stripInlineComment(r.text);
    const { assignedVar } = extractAssignmentOrLabel(clean);
    if (assignedVar) {
      registerRowVar(assignedVar, idx);
    }
  }

  const results: EvaluatedRow[] = [];
  const activeVars = new Map<string, CalcValue>();
  const knownHighlightVars = new Set<string>();
  const referencedAutoVars = new Set<string>();
  let runningAns: CalcValue | null = null;
  let lastOutputRowIdx = -1;

  // Maintain `forbiddenFutureVars` incrementally in O(1) amortized per row:
  // a variable is forbidden at row `i` iff it is not yet in `activeVars` and its last definition is `>= i`.
  const forbiddenFutureVars = new Set<string>(firstDefRowByVar.keys());
  const varsEndingBeforeRow = new Map<number, string[]>();
  for (const [varKey, lastIdx] of lastDefRowByVar.entries()) {
    const expireRow = lastIdx + 1;
    const list = varsEndingBeforeRow.get(expireRow);
    if (list) {
      list.push(varKey);
    } else {
      varsEndingBeforeRow.set(expireRow, [varKey]);
    }
  }

  // Maintain current contiguous block values incrementally in O(1) per row.
  let currentBlockValues: CalcValue[] = [];
  const getBlockValues = (): CalcValue[] => currentBlockValues;

  for (let i = 0; i < rows.length; i++) {
    const expiredVars = varsEndingBeforeRow.get(i);
    if (expiredVars) {
      for (const varKey of expiredVars) {
        forbiddenFutureVars.delete(varKey);
      }
    }

    const row = rows[i];
    const raw = row.text;
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
      currentBlockValues = [];
      results.push({
        rowId: row.id,
        lineIndex: i,
        kind: 'empty',
        value: null,
        formatted: null,
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: [],
      });
      continue;
    }

    if (isSeparatorLine(raw)) {
      // Purely visual separator: does NOT alter `runningAns` or variables!
      results.push({
        rowId: row.id,
        lineIndex: i,
        kind: 'separator',
        value: null,
        formatted: null,
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: highlightLine(raw, knownHighlightVars, settings.defaultCurrency),
      });
      continue;
    }

    if (isHelpCommand(raw) || isUnitsCommand(raw) || isCharCommand(raw)) {
      results.push({
        rowId: row.id,
        lineIndex: i,
        kind: 'command',
        value: null,
        formatted: isCharCommand(raw)
          ? 'Open Symbols ↵'
          : isUnitsCommand(raw)
            ? 'Open Units ↵'
            : 'Open Help ↵',
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: highlightLine(raw, knownHighlightVars, settings.defaultCurrency),
      });
      continue;
    }

    if (trimmed.startsWith('#')) {
      currentBlockValues = [];
      results.push({
        rowId: row.id,
        lineIndex: i,
        kind: 'heading',
        value: null,
        formatted: null,
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: highlightLine(raw, knownHighlightVars, settings.defaultCurrency),
      });
      continue;
    }

    if (trimmed.startsWith('//')) {
      results.push({
        rowId: row.id,
        lineIndex: i,
        kind: 'comment',
        value: null,
        formatted: null,
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: highlightLine(raw, knownHighlightVars, settings.defaultCurrency),
      });
      continue;
    }

    const codePart = stripInlineComment(raw);
    const { assignedVar, exprText } = extractAssignmentOrLabel(codePart);

    // Record any active `ansN` autoVars referenced by this row's expression (even while mid-typing)
    const refTokens = exprText.match(/\bans\d+\b/gi);
    if (refTokens) {
      for (const tok of refTokens) {
        const key = tok.toLowerCase();
        if (activeVars.has(key)) {
          referencedAutoVars.add(key);
        }
      }
    }

    let evaluated: CalcValue | null = null;
    let refError: string | undefined;

    try {
      evaluated = evaluateExpressionString(exprText, {
        ans: runningAns,
        variables: activeVars,
        forbiddenFutureVars,
        getBlockValues,
        rates,
        defaultCurrency: settings.defaultCurrency,
        angleUnit: settings.angleUnit,
        now,
      });

      // Numi-style trailing descriptive noun fallback: e.g. `ans - 5% discount` or `$120 / 4 people`
      // Never strip a known unit/currency or a failed conversion target (`... in/to/as <target>`).
      if (!evaluated) {
        const trailingMatch = /\s+([A-Za-z]{2,})\s*$/.exec(exprText);
        const trailingWord = trailingMatch?.[1] ?? '';
        const strippedTrailingWord = trailingMatch
          ? exprText.slice(0, trailingMatch.index)
          : exprText;
        if (
          trailingWord &&
          !resolveUnit(trailingWord) &&
          !resolveCurrency(trailingWord, settings.defaultCurrency) &&
          !/\b(?:in|to|as)\s*$/i.test(strippedTrailingWord) &&
          /[0-9%$€£¥+\-*/^()]/.test(strippedTrailingWord)
        ) {
          evaluated = evaluateExpressionString(strippedTrailingWord, {
            ans: runningAns,
            variables: activeVars,
            forbiddenFutureVars,
            getBlockValues,
            rates,
            defaultCurrency: settings.defaultCurrency,
            angleUnit: settings.angleUnit,
            now,
          });
        }
      }
    } catch (err) {
      if (err instanceof FutureReferenceError) {
        refError = err.message;
      }
    }

    if (evaluated) {
      runningAns = evaluated;
      lastOutputRowIdx = i;
      currentBlockValues.push(evaluated);

      if (assignedVar) {
        const lowerAssigned = assignedVar.toLowerCase();
        activeVars.set(assignedVar, evaluated);
        activeVars.set(lowerAssigned, evaluated);
        forbiddenFutureVars.delete(assignedVar);
        forbiddenFutureVars.delete(lowerAssigned);
        knownHighlightVars.add(assignedVar);
        knownHighlightVars.add(lowerAssigned);
      }
      if (row.autoVar) {
        const lowerAuto = row.autoVar.toLowerCase();
        activeVars.set(row.autoVar, evaluated);
        activeVars.set(lowerAuto, evaluated);
        forbiddenFutureVars.delete(row.autoVar);
        forbiddenFutureVars.delete(lowerAuto);
        knownHighlightVars.add(row.autoVar);
        knownHighlightVars.add(lowerAuto);
      }
    }

    const highlights = highlightLine(raw, knownHighlightVars, settings.defaultCurrency);

    results.push({
      rowId: row.id,
      lineIndex: i,
      kind: 'expression',
      value: evaluated,
      formatted: evaluated ? formatCalcValue(evaluated, settings) : null,
      assignedVar,
      autoVar: row.autoVar,
      isLatestAns: false,
      refError,
      highlights,
    });
  }

  if (lastOutputRowIdx >= 0) {
    results[lastOutputRowIdx].isLatestAns = true;
  }

  for (const r of results) {
    r.isAutoVarReferenced = Boolean(
      r.autoVar && r.value !== null && referencedAutoVars.has(r.autoVar.toLowerCase())
    );
  }

  return results;
}

/**
 * Computes the Numi-style bottom-right `Total: ...` value across all numeric/currency rows.
 */
export function computeSheetTotalText(
  evaluatedRows: ReadonlyArray<EvaluatedRow>,
  settings: CalculatorSettings,
  rates: Record<string, number>
): string | null {
  const values = evaluatedRows
    .map((r) => r.value)
    .filter((v): v is CalcValue => v !== null && v.kind !== 'date' && v.kind !== 'percent');
  if (values.length === 0) return null;

  const hasCurrency = values.some((v) => v.kind === 'currency');
  if (hasCurrency) {
    const targetCurr =
      values.find((v) => v.kind === 'currency')?.currency ?? settings.defaultCurrency;
    let sum = 0;
    for (const v of values) {
      if (v.kind === 'currency' && v.currency) {
        sum += convertCurrency(v.amount, v.currency, targetCurr, rates);
      } else if (v.kind === 'number') {
        sum += v.amount;
      }
    }
    return formatCalcValue({ kind: 'currency', amount: sum, currency: targetCurr }, settings);
  }

  const totalNum = values.reduce((acc, v) => acc + v.amount, 0);
  return formatCalcValue({ kind: 'number', amount: totalNum }, settings);
}
