import type {
  CalcValue,
  CalculatorSettings,
  EvaluatedRow,
  SheetRow,
  ThousandsSeparator,
} from '../types';
import { convertCurrency, getCurrencyInfo, resolveCurrency } from './currencies';
import {
  AGGREGATE_FUNCTIONS,
  ASCII_CONSTANTS,
  DATE_KEYWORDS,
  PREPOSITION_KEYWORDS,
  REF_KEYWORDS,
} from './lexicon';
import { evaluateExpressionString, FutureReferenceError } from './parser';
import {
  highlightLine,
  isCharCommand,
  isHelpCommand,
  isSeparatorLine,
  isUnitsCommand,
} from './tokenizer';
import { resolveUnit, UNITS_BY_ID } from './units';

const RESERVED_VAR_NAMES = new Set([
  ...REF_KEYWORDS,
  ...AGGREGATE_FUNCTIONS,
  ...ASCII_CONSTANTS,
  ...PREPOSITION_KEYWORDS,
  ...DATE_KEYWORDS,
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
    const info = getCurrencyInfo(val.currency);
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
    const info = getCurrencyInfo(val.currency);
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
    let best = formatValueWithUnit(
      val,
      formatNumberRaw(scaled, startDec, 'none', 0) + suffix,
      sign
    );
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

function extractRowDeclaredVars(row: SheetRow): readonly string[] {
  const decls: string[] = [];
  if (row.autoVar) {
    decls.push(row.autoVar.toLowerCase());
  }
  const clean = stripInlineComment(row.text);
  const { assignedVar } = extractAssignmentOrLabel(clean);
  if (assignedVar) {
    const lower = assignedVar.toLowerCase();
    if (!decls.includes(lower)) {
      decls.push(lower);
    }
  }
  return decls;
}

interface EvalRowState {
  activeVars: Map<string, CalcValue>;
  knownHighlightVars: Set<string>;
  forbiddenFutureVars: Set<string>;
  lastDefRow: Map<string, number>;
  runningAns: CalcValue | null;
  lastOutputRowIdx: number;
  currentBlockValues: CalcValue[];
}

function evaluateSingleRow(
  row: SheetRow,
  i: number,
  settings: CalculatorSettings,
  rates: Record<string, number>,
  now: Date | undefined,
  state: EvalRowState
): { evaluatedRow: EvaluatedRow; matchedAutoRefs: readonly string[] } {
  const expireRowVarIfLast = (name: string | undefined, rowIdx: number) => {
    if (!name) return;
    const key = name.toLowerCase();
    if (state.lastDefRow.get(key) === rowIdx) {
      state.forbiddenFutureVars.delete(key);
    }
  };

  const registerKnownHighlightVar = (name: string) => {
    state.knownHighlightVars.add(name.toLowerCase());
  };

  const getBlockValues = (): CalcValue[] => state.currentBlockValues;

  const raw = row.text;
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    state.currentBlockValues = [];
    expireRowVarIfLast(row.autoVar, i);
    return {
      evaluatedRow: {
        rowId: row.id,
        lineIndex: i,
        kind: 'empty',
        value: null,
        formatted: null,
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: [],
      },
      matchedAutoRefs: [],
    };
  }

  if (isSeparatorLine(raw)) {
    // Purely visual separator: does NOT alter `runningAns` or variables!
    expireRowVarIfLast(row.autoVar, i);
    return {
      evaluatedRow: {
        rowId: row.id,
        lineIndex: i,
        kind: 'separator',
        value: null,
        formatted: null,
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: highlightLine(raw, state.knownHighlightVars, settings.defaultCurrency),
      },
      matchedAutoRefs: [],
    };
  }

  if (isHelpCommand(raw) || isUnitsCommand(raw) || isCharCommand(raw)) {
    expireRowVarIfLast(row.autoVar, i);
    return {
      evaluatedRow: {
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
        highlights: highlightLine(raw, state.knownHighlightVars, settings.defaultCurrency),
      },
      matchedAutoRefs: [],
    };
  }

  if (trimmed.startsWith('#')) {
    state.currentBlockValues = [];
    expireRowVarIfLast(row.autoVar, i);
    return {
      evaluatedRow: {
        rowId: row.id,
        lineIndex: i,
        kind: 'heading',
        value: null,
        formatted: null,
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: highlightLine(raw, state.knownHighlightVars, settings.defaultCurrency),
      },
      matchedAutoRefs: [],
    };
  }

  if (trimmed.startsWith('//')) {
    expireRowVarIfLast(row.autoVar, i);
    return {
      evaluatedRow: {
        rowId: row.id,
        lineIndex: i,
        kind: 'comment',
        value: null,
        formatted: null,
        autoVar: row.autoVar,
        isLatestAns: false,
        highlights: highlightLine(raw, state.knownHighlightVars, settings.defaultCurrency),
      },
      matchedAutoRefs: [],
    };
  }

  const codePart = stripInlineComment(raw);
  const { assignedVar, exprText } = extractAssignmentOrLabel(codePart);

  // Record any active `ansN` autoVars referenced by this row's expression (even while mid-typing)
  const matchedAutoRefs: string[] = [];
  const refTokens = exprText.match(/\bans\d+\b/gi);
  if (refTokens) {
    for (const tok of refTokens) {
      const key = tok.toLowerCase();
      if (state.activeVars.has(key) && !matchedAutoRefs.includes(key)) {
        matchedAutoRefs.push(key);
      }
    }
  }

  let evaluated: CalcValue | null = null;
  let refError: string | undefined;

  try {
    evaluated = evaluateExpressionString(exprText, {
      ans: state.runningAns,
      variables: state.activeVars,
      forbiddenFutureVars: state.forbiddenFutureVars,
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
          ans: state.runningAns,
          variables: state.activeVars,
          forbiddenFutureVars: state.forbiddenFutureVars,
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
    state.runningAns = evaluated;
    state.lastOutputRowIdx = i;
    state.currentBlockValues.push(evaluated);

    if (assignedVar) {
      const lowerAssigned = assignedVar.toLowerCase();
      state.activeVars.set(assignedVar, evaluated);
      state.activeVars.set(lowerAssigned, evaluated);
      state.forbiddenFutureVars.delete(lowerAssigned);
      registerKnownHighlightVar(assignedVar);
    }
    if (row.autoVar) {
      const lowerAuto = row.autoVar.toLowerCase();
      state.activeVars.set(row.autoVar, evaluated);
      state.activeVars.set(lowerAuto, evaluated);
      state.forbiddenFutureVars.delete(lowerAuto);
      registerKnownHighlightVar(row.autoVar);
    }
  }

  expireRowVarIfLast(assignedVar, i);
  expireRowVarIfLast(row.autoVar, i);

  const highlights = highlightLine(raw, state.knownHighlightVars, settings.defaultCurrency);

  return {
    evaluatedRow: {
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
    },
    matchedAutoRefs,
  };
}

const CHECKPOINT_STRIDE = 32;

interface EvalCheckpoint {
  index: number;
  activeVars: Map<string, CalcValue>;
  knownHighlightVars: Set<string>;
  runningAns: CalcValue | null;
  lastOutputRowIdx: number;
  currentBlockValues: CalcValue[];
}

function captureCheckpoint(index: number, state: EvalRowState): EvalCheckpoint {
  return {
    index,
    activeVars: new Map(state.activeVars),
    knownHighlightVars: new Set(state.knownHighlightVars),
    runningAns: state.runningAns,
    lastOutputRowIdx: state.lastOutputRowIdx,
    currentBlockValues: state.currentBlockValues.slice(),
  };
}

/**
 * Stateful incremental sheet evaluator that reuses immutable prefix rows and periodic
 * checkpoints across edits while matching `evaluateSheet` output identically.
 */
export class SheetEvalSession {
  private prevRows: SheetRow[] = [];
  private prevResults: EvaluatedRow[] = [];
  private rowDecls: Array<readonly string[]> = [];
  private rowAutoRefs: Array<readonly string[]> = [];
  private autoVarRefCounts = new Map<string, number>();
  private periodicCheckpoints = new Map<number, EvalCheckpoint>();
  private rollingCheckpoint: EvalCheckpoint | null = null;

  private ratesRef: Record<string, number> | null = null;
  private nowMs: number | null = null;
  private defaultCurrency = '';
  private angleUnit: CalculatorSettings['angleUnit'] = 'deg';
  private precision = -1;
  private thousandsSeparator: ThousandsSeparator = 'space';

  reset(): void {
    this.prevRows = [];
    this.prevResults = [];
    this.rowDecls = [];
    this.rowAutoRefs = [];
    this.autoVarRefCounts.clear();
    this.periodicCheckpoints.clear();
    this.rollingCheckpoint = null;
  }

  evaluate(
    rows: SheetRow[],
    settings: CalculatorSettings,
    rates: Record<string, number>,
    now?: Date
  ): EvaluatedRow[] {
    const nextNowMs = now ? now.getTime() : null;
    if (
      this.ratesRef !== rates ||
      this.nowMs !== nextNowMs ||
      this.defaultCurrency !== settings.defaultCurrency ||
      this.angleUnit !== settings.angleUnit ||
      this.precision !== settings.precision ||
      this.thousandsSeparator !== settings.thousandsSeparator
    ) {
      this.reset();
      this.ratesRef = rates;
      this.nowMs = nextNowMs;
      this.defaultCurrency = settings.defaultCurrency;
      this.angleUnit = settings.angleUnit;
      this.precision = settings.precision;
      this.thousandsSeparator = settings.thousandsSeparator;
    }

    const minLen = Math.min(this.prevRows.length, rows.length);
    let dirtyIdx = 0;
    while (dirtyIdx < minLen && this.prevRows[dirtyIdx] === rows[dirtyIdx]) {
      dirtyIdx++;
    }

    if (
      this.prevResults.length === rows.length &&
      dirtyIdx === rows.length &&
      rows.length === this.prevRows.length
    ) {
      return this.prevResults.map((r) => ({ ...r }));
    }

    const nextRowDecls: Array<readonly string[]> = this.rowDecls.slice(0, dirtyIdx);
    for (let i = dirtyIdx; i < rows.length; i++) {
      nextRowDecls.push(extractRowDeclaredVars(rows[i]));
    }

    let chosenCp: EvalCheckpoint | null = null;
    if (this.prevRows.length > 0 && rows.length > 0) {
      const maxStart = Math.min(dirtyIdx, rows.length - 1);
      if (this.rollingCheckpoint && this.rollingCheckpoint.index <= maxStart) {
        chosenCp = this.rollingCheckpoint;
      }
      const periodicIdx = Math.floor(maxStart / CHECKPOINT_STRIDE) * CHECKPOINT_STRIDE;
      const periodicCp = this.periodicCheckpoints.get(periodicIdx);
      if (periodicCp && (!chosenCp || periodicCp.index > chosenCp.index)) {
        chosenCp = periodicCp;
      }
    }

    let startIdx = chosenCp ? chosenCp.index : 0;

    if (startIdx > 0) {
      const oldSuffixVars = new Set<string>();
      for (let i = startIdx; i < this.rowDecls.length; i++) {
        for (const v of this.rowDecls[i]) oldSuffixVars.add(v);
      }
      const newSuffixVars = new Set<string>();
      for (let i = startIdx; i < nextRowDecls.length; i++) {
        for (const v of nextRowDecls[i]) newSuffixVars.add(v);
      }
      let suffixVarsMatch = oldSuffixVars.size === newSuffixVars.size;
      if (suffixVarsMatch) {
        for (const v of oldSuffixVars) {
          if (!newSuffixVars.has(v)) {
            suffixVarsMatch = false;
            break;
          }
        }
      }
      if (!suffixVarsMatch) {
        startIdx = 0;
        chosenCp = null;
      }
    }

    const lastDefRow = new Map<string, number>();
    for (let i = startIdx; i < nextRowDecls.length; i++) {
      for (const v of nextRowDecls[i]) {
        lastDefRow.set(v, i);
      }
    }

    const activeVars = chosenCp ? new Map(chosenCp.activeVars) : new Map<string, CalcValue>();
    const knownHighlightVars = chosenCp ? new Set(chosenCp.knownHighlightVars) : new Set<string>();
    const forbiddenFutureVars = new Set<string>();
    for (const v of lastDefRow.keys()) {
      if (!activeVars.has(v)) {
        forbiddenFutureVars.add(v);
      }
    }

    const state: EvalRowState = {
      activeVars,
      knownHighlightVars,
      forbiddenFutureVars,
      lastDefRow,
      runningAns: chosenCp ? chosenCp.runningAns : null,
      lastOutputRowIdx: chosenCp ? chosenCp.lastOutputRowIdx : -1,
      currentBlockValues: chosenCp ? chosenCp.currentBlockValues.slice() : [],
    };

    if (startIdx === 0) {
      this.autoVarRefCounts.clear();
      this.rowAutoRefs = [];
      this.periodicCheckpoints.clear();
      this.rollingCheckpoint = null;
    } else {
      for (let i = startIdx; i < this.rowAutoRefs.length; i++) {
        for (const key of this.rowAutoRefs[i]) {
          const nextCount = (this.autoVarRefCounts.get(key) ?? 0) - 1;
          if (nextCount <= 0) {
            this.autoVarRefCounts.delete(key);
          } else {
            this.autoVarRefCounts.set(key, nextCount);
          }
        }
      }
      this.rowAutoRefs.length = startIdx;
      for (const cpIdx of Array.from(this.periodicCheckpoints.keys())) {
        if (cpIdx > startIdx) {
          this.periodicCheckpoints.delete(cpIdx);
        }
      }
      if (this.rollingCheckpoint && this.rollingCheckpoint.index > dirtyIdx) {
        this.rollingCheckpoint = null;
      }
    }

    const results: EvaluatedRow[] = new Array(rows.length);

    for (let i = startIdx; i < rows.length; i++) {
      if (i % CHECKPOINT_STRIDE === 0) {
        this.periodicCheckpoints.set(i, captureCheckpoint(i, state));
      }
      if (i === dirtyIdx) {
        this.rollingCheckpoint = captureCheckpoint(i, state);
      }

      const { evaluatedRow, matchedAutoRefs } = evaluateSingleRow(
        rows[i],
        i,
        settings,
        rates,
        now,
        state
      );
      this.rowAutoRefs[i] = matchedAutoRefs;
      for (const key of matchedAutoRefs) {
        this.autoVarRefCounts.set(key, (this.autoVarRefCounts.get(key) ?? 0) + 1);
      }
      results[i] = evaluatedRow;
    }

    for (let i = 0; i < startIdx; i++) {
      const prevRow = this.prevResults[i];
      const wantLatest = i === state.lastOutputRowIdx;
      const wantRef = Boolean(
        prevRow.autoVar &&
          prevRow.value !== null &&
          (this.autoVarRefCounts.get(prevRow.autoVar.toLowerCase()) ?? 0) > 0
      );
      results[i] = {
        ...prevRow,
        isLatestAns: wantLatest,
        isAutoVarReferenced: wantRef,
      };
    }

    for (let i = startIdx; i < rows.length; i++) {
      const r = results[i];
      r.isLatestAns = i === state.lastOutputRowIdx;
      r.isAutoVarReferenced = Boolean(
        r.autoVar &&
          r.value !== null &&
          (this.autoVarRefCounts.get(r.autoVar.toLowerCase()) ?? 0) > 0
      );
    }

    this.prevRows = rows.slice();
    this.prevResults = results.map((r) => ({ ...r }));
    this.rowDecls = nextRowDecls;

    return results;
  }
}

export function evaluateSheet(
  rows: SheetRow[],
  settings: CalculatorSettings,
  rates: Record<string, number>,
  now?: Date
): EvaluatedRow[] {
  const lastDefRow = new Map<string, number>();

  for (let idx = 0; idx < rows.length; idx++) {
    for (const v of extractRowDeclaredVars(rows[idx])) {
      lastDefRow.set(v, idx);
    }
  }

  const results: EvaluatedRow[] = [];
  const referencedAutoVars = new Set<string>();
  const state: EvalRowState = {
    activeVars: new Map<string, CalcValue>(),
    knownHighlightVars: new Set<string>(),
    forbiddenFutureVars: new Set<string>(lastDefRow.keys()),
    lastDefRow,
    runningAns: null,
    lastOutputRowIdx: -1,
    currentBlockValues: [],
  };

  for (let i = 0; i < rows.length; i++) {
    const { evaluatedRow, matchedAutoRefs } = evaluateSingleRow(
      rows[i],
      i,
      settings,
      rates,
      now,
      state
    );
    for (const key of matchedAutoRefs) {
      referencedAutoVars.add(key);
    }
    results.push(evaluatedRow);
  }

  if (state.lastOutputRowIdx >= 0) {
    results[state.lastOutputRowIdx].isLatestAns = true;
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
