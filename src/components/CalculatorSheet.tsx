import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type {
  CalculatorSettings,
  EvaluatedRow,
  FontSizeOption,
  HighlightSpan,
  SheetRow,
} from '../types';
import { formatCompactCalcValue } from '../engine/evaluator';
import { DEFAULT_ANSWER_COL_RATIO } from '../engine/storage';
import { isBareHeadingPrompt } from '../engine/tabNaming';
import { isCharCommand, isHelpCommand, isUnitsCommand } from '../engine/tokenizer';
import { autoSpaceExpression, buildAnswerInsertText } from '../engine/autoSpace';
import { useColumnDivider } from '../hooks/useColumnDivider';
import { type SheetCursorState, useMultiRowSelection } from '../hooks/useMultiRowSelection';
import {
  getRowSelectionBounds,
  isRowAnswerSelected,
  ONC_ROWS_CLIPBOARD_MIME,
  splitHighlightSpans,
} from '../utils/sheetSelection';

export interface CalculatorSheetHandle {
  insertAtCursor: (snippet: string, options?: { padToken?: boolean }) => void;
  focusCurrentCursor: () => void;
  focusRow: (rowIndex: number, caretPos?: number) => void;
  scrollActiveRowIntoView: () => void;
  scrollToBottom: () => void;
}

const SHEET_NAME_SUGGESTIONS = [
  'Trip Budget',
  'Monthly Expenses',
  'Project Estimate',
  'Tax Breakdown',
  'Home Renovation',
];

function pickSuggestionForTab(tabId: string): string {
  let hash = 0;
  for (let i = 0; i < tabId.length; i++) {
    hash = (hash * 31 + tabId.charCodeAt(i)) >>> 0;
  }
  return SHEET_NAME_SUGGESTIONS[hash % SHEET_NAME_SUGGESTIONS.length];
}

interface CalculatorSheetProps {
  ref?: React.Ref<CalculatorSheetHandle>;
  tabId: string;
  rows: SheetRow[];
  evaluatedRows: EvaluatedRow[];
  nextAutoVarIndex: number;
  settings: CalculatorSettings;
  tourTypingRowId?: string | null;
  onUpdateRows: (newRows: SheetRow[], newNextAutoVarIndex?: number, pushHistory?: boolean) => void;
  onChangeAnswerColRatio: (ratio: number) => void;
  onOpenHelp: () => void;
  onOpenCharPicker: () => void;
  onOpenUnits: () => void;
  onNotify: (message: string) => void;
}

function makeRowId(): string {
  return `row-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function renderHighlightedTokens(
  highlights: HighlightSpan[],
  selStart: number | null,
  selEnd: number | null,
  selIncludeNewline: boolean
): React.ReactNode {
  const pieces = splitHighlightSpans(highlights, selStart, selEnd);
  const renderPiece = (piece: (typeof pieces)[number], pIdx: number) => {
    const origSpan = highlights[piece.originalSpanIndex];
    const prevChar =
      origSpan.text.length >= 2
        ? origSpan.text[origSpan.text.length - 2]
        : (highlights[piece.originalSpanIndex - 1]?.text.slice(-1) ?? '');
    const nextChar = highlights[piece.originalSpanIndex + 1]?.text[0] ?? '';
    const needsHyphenWbr =
      piece.endsOriginalSpan &&
      origSpan.text.endsWith('-') &&
      /[A-Za-z0-9]/.test(prevChar) &&
      /[\d√]/.test(nextChar);
    return (
      <React.Fragment key={pIdx}>
        <span
          data-expr-text="true"
          className={`tok tok-${piece.type}${piece.category ? ` tok-unit-${piece.category}` : ''}`}
        >
          {piece.text}
        </span>
        {needsHyphenWbr ? <wbr /> : null}
      </React.Fragment>
    );
  };

  if (selStart === null || selEnd === null) {
    return pieces.map((piece, pIdx) => renderPiece(piece, pIdx));
  }

  const beforePieces: Array<{ piece: (typeof pieces)[number]; pIdx: number }> = [];
  const selectedPieces: Array<{ piece: (typeof pieces)[number]; pIdx: number }> = [];
  const afterPieces: Array<{ piece: (typeof pieces)[number]; pIdx: number }> = [];

  let seenSelected = false;
  for (let pIdx = 0; pIdx < pieces.length; pIdx++) {
    const piece = pieces[pIdx];
    if (piece.selected) {
      seenSelected = true;
      selectedPieces.push({ piece, pIdx });
    } else if (!seenSelected) {
      beforePieces.push({ piece, pIdx });
    } else {
      afterPieces.push({ piece, pIdx });
    }
  }

  return (
    <>
      {beforePieces.map(({ piece, pIdx }) => renderPiece(piece, pIdx))}
      {selectedPieces.length > 0 ? (
        <span className="expr-sel-run">
          {selectedPieces.map(({ piece, pIdx }) => renderPiece(piece, pIdx))}
        </span>
      ) : selIncludeNewline ? (
        <span className="expr-sel-eol-mark" />
      ) : null}
      {afterPieces.map(({ piece, pIdx }) => renderPiece(piece, pIdx))}
    </>
  );
}

const CHAR_ADVANCE_BY_FONT_SIZE: Record<FontSizeOption, number> = {
  sm: 7.5,
  md: 8.4,
  lg: 9.6,
};

interface ResultDisplayLayout {
  showBadge: boolean;
  displayValue: string;
  isOverflowing: boolean;
  showExactTip: boolean;
}

function formatResultChipTitle(
  formatted: string,
  showExactTip: boolean,
  canReference: boolean,
  refLabel: string
): string {
  if (showExactTip) {
    return `${formatted} · ${
      canReference
        ? `Click to reference ${refLabel} · ⌥Click to copy exact`
        : '⌥Click to copy exact'
    }`;
  }
  return canReference
    ? `Click to reference ${refLabel} at cursor · ⌥Click to copy`
    : 'Move cursor to a row below to reference · ⌥Click to copy';
}

function computeResultDisplay(
  ev: EvaluatedRow,
  sheetWidth: number,
  answerColRatio: number,
  settings: CalculatorSettings
): ResultDisplayLayout {
  const formatted = ev.formatted ?? '';
  const showBadge = Boolean(ev.autoVar && ev.isAutoVarReferenced);
  const badgePx = showBadge && ev.autoVar ? Math.ceil(ev.autoVar.length * 5.7 + 9) + 5 : 0;
  const charAdvancePx = CHAR_ADVANCE_BY_FONT_SIZE[settings.fontSize];
  const rightGutterPx = settings.accessibilityMode ? 50 : 44;
  const availPx = sheetWidth * answerColRatio - rightGutterPx - badgePx;
  const maxChars = Math.max(2, Math.floor(availPx / charAdvancePx));
  const compact =
    formatted.length > maxChars && ev.value
      ? formatCompactCalcValue(ev.value, settings, maxChars)
      : null;
  const displayValue = compact && compact.length < formatted.length ? compact : formatted;
  const isCompacted = displayValue !== formatted;
  const isOverflowing = displayValue.length * (charAdvancePx + 0.15) > availPx;
  return {
    showBadge,
    displayValue,
    isOverflowing,
    showExactTip: isCompacted || isOverflowing,
  };
}

function resolveClickedAutoVar(
  rows: SheetRow[],
  evaluatedRows: EvaluatedRow[],
  clickedIndex: number,
  evalRow: EvaluatedRow,
  nextAutoVarIndex: number
): { varToken: string; nextRows: SheetRow[]; nextAutoVarIndex: number } {
  const nextRows = [...rows];
  if (evalRow.assignedVar) {
    return { varToken: evalRow.assignedVar, nextRows, nextAutoVarIndex };
  }
  if (rows[clickedIndex].autoVar) {
    return { varToken: rows[clickedIndex].autoVar!, nextRows, nextAutoVarIndex };
  }

  // Pick the lowest free `ansN` not used by any actively referenced row or named variable
  const activeNames = new Set(
    rows.flatMap((r, idx) => {
      const names: string[] = [];
      if (evaluatedRows[idx]?.assignedVar) {
        names.push(evaluatedRows[idx].assignedVar!.toLowerCase());
      }
      if (r.autoVar && evaluatedRows[idx]?.isAutoVarReferenced) {
        names.push(r.autoVar.toLowerCase());
      }
      return names;
    })
  );
  let candidateIdx = 1;
  while (activeNames.has(`ans${candidateIdx}`)) {
    candidateIdx++;
  }
  const varToken = `ans${candidateIdx}`;

  // Clear any dead unreferenced row that previously held this same recycled name
  for (let i = 0; i < nextRows.length; i++) {
    if (
      i !== clickedIndex &&
      nextRows[i].autoVar?.toLowerCase() === varToken.toLowerCase() &&
      !evaluatedRows[i]?.isAutoVarReferenced
    ) {
      const { autoVar: _removed, ...rest } = nextRows[i];
      nextRows[i] = rest;
    }
  }
  nextRows[clickedIndex] = { ...nextRows[clickedIndex], autoVar: varToken };

  return {
    varToken,
    nextRows,
    nextAutoVarIndex: Math.max(nextAutoVarIndex, candidateIdx + 1),
  };
}

export function CalculatorSheet({
  ref,
  tabId,
  rows,
  evaluatedRows,
  nextAutoVarIndex,
  settings,
  tourTypingRowId = null,
  onUpdateRows,
  onChangeAnswerColRatio,
  onOpenHelp,
  onOpenCharPicker,
  onOpenUnits,
  onNotify,
}: CalculatorSheetProps) {
  const defaultCurrency = settings.defaultCurrency;
  const [focusedRowIndex, setFocusedRowIndex] = useState<number>(Math.max(0, rows.length - 1));
  const focusedRowIndexRef = useRef<number>(focusedRowIndex);
  focusedRowIndexRef.current = focusedRowIndex;
  const getCanReference = useCallback(
    (rowIndex: number) => focusedRowIndexRef.current > rowIndex,
    []
  );
  const [rejectedRowId, setRejectedRowId] = useState<string | null>(null);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);
  const [sheetWidth, setSheetWidth] = useState<number>(490);
  const [liveStatus, setLiveStatus] = useState<string>('');

  const cursorRef = useRef<SheetCursorState>({
    rowIndex: Math.max(0, rows.length - 1),
    start: rows[rows.length - 1]?.text.length ?? 0,
    end: rows[rows.length - 1]?.text.length ?? 0,
  });
  const insertionTargetRef = useRef<SheetCursorState>(cursorRef.current);
  const tabTraversalDirRef = useRef<'backward' | 'forward' | null>(null);

  const inputRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const rowElRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const paneRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRowsRef = useRef<HTMLDivElement>(null);
  const pendingFocusRef = useRef<{ rowId: string; start: number; end: number } | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const rejectedTimerRef = useRef<number | null>(null);
  const syncingHeightsRef = useRef(false);
  const measuredRowTextRef = useRef<Map<string, string>>(new Map());
  const lastLayoutSigRef = useRef<string>('');
  const prevObservedWidthRef = useRef<number>(490);
  const scrollFadeRafRef = useRef<number | null>(null);
  const userScrolledAwayRef = useRef(false);

  const isStarterOnlySheet = rows.length === 1 && rows[0].text.length === 0;
  const divider = useColumnDivider({
    paneRef,
    ratio: settings.answerColRatio ?? DEFAULT_ANSWER_COL_RATIO,
    disabled: isStarterOnlySheet,
    onCommitRatio: onChangeAnswerColRatio,
  });

  const selection = useMultiRowSelection({
    tabId,
    rows,
    evaluatedRows,
    defaultCurrency,
    paneRef,
    scrollerRef,
    inputRefs,
    rowElRefs,
    cursorRef,
    insertionTargetRef,
    pendingFocusRef,
    makeRowId,
    setFocusedRowIndex,
    onUpdateRows,
    onNotify,
    onLiveStatus: setLiveStatus,
  });

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (rejectedTimerRef.current !== null) window.clearTimeout(rejectedTimerRef.current);
      if (scrollFadeRafRef.current !== null) {
        window.cancelAnimationFrame(scrollFadeRafRef.current);
        scrollFadeRafRef.current = null;
      }
    };
  }, []);

  const syncScrollFades = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const hasTop = scroller.scrollTop > 2;
    const hasBottom = scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2;
    scroller.classList.toggle('has-scroll-top', hasTop);
    scroller.classList.toggle('has-scroll-bottom', hasBottom);
  }, []);

  const scheduleSyncScrollFades = useCallback(() => {
    if (scrollFadeRafRef.current !== null) return;
    scrollFadeRafRef.current = window.requestAnimationFrame(() => {
      scrollFadeRafRef.current = null;
      syncScrollFades();
    });
  }, [syncScrollFades]);

  const scrollToBottom = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
    syncScrollFades();
  }, [syncScrollFades]);

  const syncRowHeights = useCallback((forceAll = false) => {
    if (syncingHeightsRef.current) return;
    syncingHeightsRef.current = true;
    try {
      const measured = measuredRowTextRef.current;
      for (const id of measured.keys()) {
        if (!inputRefs.current.has(id)) {
          measured.delete(id);
        }
      }

      const dirty: Array<{
        rowId: string;
        ta: HTMLTextAreaElement;
        cell: HTMLElement;
        hl: HTMLElement;
      }> = [];

      for (const [rowId, ta] of inputRefs.current.entries()) {
        if (!forceAll && measured.get(rowId) === ta.value) continue;
        const cell = ta.parentElement;
        const hl = cell?.querySelector<HTMLElement>('.expr-highlight-layer');
        if (!cell || !hl) continue;
        dirty.push({ rowId, ta, cell, hl });
      }

      if (dirty.length === 0) return;

      // Pass 1 (writes): clear any previous minHeight before reading
      for (const item of dirty) {
        if (item.cell.style.minHeight) {
          item.cell.style.minHeight = '';
        }
      }

      // Pass 2 (reads): batch-measure in a single layout pass
      const heights = dirty.map((item) => ({
        taH: item.ta.scrollHeight,
        hlH: item.hl.offsetHeight,
      }));

      // Pass 3 (writes): apply needed minHeight and record measured text
      for (let i = 0; i < dirty.length; i++) {
        const item = dirty[i];
        const { taH, hlH } = heights[i];
        const nextMin = taH > hlH ? `${taH}px` : '';
        if (item.cell.style.minHeight !== nextMin) {
          item.cell.style.minHeight = nextMin;
        }
        measured.set(item.rowId, item.ta.value);
      }
    } finally {
      syncingHeightsRef.current = false;
    }
  }, []);

  // Measure initial sheet width once on mount (subsequent width changes come from ResizeObserver)
  useLayoutEffect(() => {
    const widthEl = scrollerRef.current ?? paneRef.current;
    if (!widthEl) return;
    const initWidth = widthEl.clientWidth || 490;
    prevObservedWidthRef.current = initWidth;
    setSheetWidth((prev) => (prev === initWidth ? prev : initWidth));
  }, []);

  useLayoutEffect(() => {
    const layoutSig = `${tabId}|${sheetWidth}|${Math.round(divider.liveRatio * 1000)}|${settings.fontSize}|${settings.fontWeight}`;
    const layoutChanged = layoutSig !== lastLayoutSigRef.current;
    lastLayoutSigRef.current = layoutSig;

    syncRowHeights(layoutChanged);
    scheduleSyncScrollFades();

    if (!layoutChanged || divider.isDragging) return;
    const raf = requestAnimationFrame(() => {
      syncRowHeights(true);
      syncScrollFades();
    });
    return () => cancelAnimationFrame(raf);
  }, [
    rows,
    evaluatedRows,
    tabId,
    sheetWidth,
    divider.liveRatio,
    divider.isDragging,
    settings.fontSize,
    settings.fontWeight,
    syncRowHeights,
    syncScrollFades,
    scheduleSyncScrollFades,
  ]);

  useEffect(() => {
    const pane = paneRef.current;
    const scroller = scrollerRef.current;
    const container = sheetRowsRef.current;
    if (!pane || !scroller || !container || typeof ResizeObserver === 'undefined') return;
    let rafId: number | null = null;
    const ro = new ResizeObserver(() => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const nextWidth = scroller.clientWidth || pane.clientWidth || 490;
        const widthChanged = nextWidth !== prevObservedWidthRef.current;
        if (widthChanged) {
          prevObservedWidthRef.current = nextWidth;
          setSheetWidth((prev) => (prev === nextWidth ? prev : nextWidth));
          syncRowHeights(true);
        }
        syncScrollFades();
      });
    });
    ro.observe(pane);
    ro.observe(scroller);
    ro.observe(container);
    return () => {
      ro.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [syncRowHeights, syncScrollFades]);

  // Announce active-row math results on a 300ms debounce ONLY when Accessibility Mode (AA) is enabled
  const activeFormatted = evaluatedRows[focusedRowIndex]?.formatted ?? '';
  useEffect(() => {
    if (!settings.accessibilityMode) {
      setLiveStatus('');
      return;
    }
    if (!activeFormatted) return;
    const timer = window.setTimeout(() => {
      setLiveStatus(`Line ${focusedRowIndex + 1}: ${activeFormatted}`);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [settings.accessibilityMode, focusedRowIndex, activeFormatted]);

  // Apply pending programmatic focus & selection after row split/merge/insert
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    const input = inputRefs.current.get(pending.rowId);
    if (input) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(pending.start, pending.end);
      input.scrollIntoView({ block: 'nearest' });
      const idx = rows.findIndex((r) => r.id === pending.rowId);
      if (idx >= 0) {
        setFocusedRowIndex(idx);
        const nextCursor = { rowIndex: idx, start: pending.start, end: pending.end };
        cursorRef.current = nextCursor;
        insertionTargetRef.current = nextCursor;
      }
      pendingFocusRef.current = null;
    }
  }, [rows]);

  // Reset cursor and scroll to bottom on initial open or when switching tabs
  useLayoutEffect(() => {
    userScrolledAwayRef.current = false;
    const lastIdx = Math.max(0, rows.length - 1);
    const len = rows[lastIdx]?.text.length ?? 0;
    setFocusedRowIndex(lastIdx);
    const nextCursor = { rowIndex: lastIdx, start: len, end: len };
    cursorRef.current = nextCursor;
    insertionTargetRef.current = nextCursor;
    syncRowHeights(true);
    scrollToBottom();

    let cancelled = false;
    const raf = requestAnimationFrame(() => {
      if (cancelled || userScrolledAwayRef.current) return;
      syncRowHeights(true);
      scrollToBottom();
    });
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (cancelled || userScrolledAwayRef.current) return;
        syncRowHeights(true);
        scrollToBottom();
      });
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [tabId, syncRowHeights, scrollToBottom]);

  useImperativeHandle(
    ref,
    () => ({
      insertAtCursor: (snippet: string, options?: { padToken?: boolean }) => {
        if (selection.replaceIfActive(snippet)) return;
        const safeRowIdx = Math.min(Math.max(0, cursorRef.current.rowIndex), rows.length - 1);
        const targetRow = rows[safeRowIdx];
        if (!targetRow) return;
        const safeStart = Math.min(cursorRef.current.start, targetRow.text.length);
        const safeEnd = Math.min(cursorRef.current.end, targetRow.text.length);
        let inserted = snippet;
        if (options?.padToken) {
          const beforeChar = safeStart > 0 ? targetRow.text[safeStart - 1] : '';
          const afterChar = safeEnd < targetRow.text.length ? targetRow.text[safeEnd] : '';
          const lead = beforeChar && !/[\s(]/.test(beforeChar) ? ' ' : '';
          const trail = afterChar && /[0-9A-Za-z\u00B0]/.test(afterChar) ? ' ' : '';
          inserted = lead + snippet + trail;
        }
        const nextText =
          targetRow.text.slice(0, safeStart) + inserted + targetRow.text.slice(safeEnd);
        const nextPos = safeStart + inserted.length;
        const nextRows = rows.map((r, i) => (i === safeRowIdx ? { ...r, text: nextText } : r));
        pendingFocusRef.current = { rowId: targetRow.id, start: nextPos, end: nextPos };
        onUpdateRows(nextRows, undefined, true);
      },
      focusCurrentCursor: () => {
        selection.clearSelection();
        const safeRowIdx = Math.min(Math.max(0, cursorRef.current.rowIndex), rows.length - 1);
        const targetRow = rows[safeRowIdx];
        if (!targetRow) return;
        const input = inputRefs.current.get(targetRow.id);
        if (input) {
          const pos = Math.min(cursorRef.current.start, targetRow.text.length);
          input.focus({ preventScroll: true });
          input.setSelectionRange(pos, pos);
          setFocusedRowIndex(safeRowIdx);
        }
      },
      scrollActiveRowIntoView: () => {
        const safeRowIdx = Math.min(Math.max(0, cursorRef.current.rowIndex), rows.length - 1);
        const targetRow = rows[safeRowIdx];
        if (!targetRow) return;
        const input = inputRefs.current.get(targetRow.id);
        input?.scrollIntoView({ block: 'nearest' });
      },
      scrollToBottom: () => {
        userScrolledAwayRef.current = false;
        syncRowHeights();
        scrollToBottom();
      },
      focusRow: (rowIndex: number, caretPos?: number) => {
        selection.clearSelection();
        const safeRowIdx = Math.min(Math.max(0, rowIndex), rows.length - 1);
        const targetRow = rows[safeRowIdx];
        if (!targetRow) return;
        const pos = Math.min(caretPos ?? targetRow.text.length, targetRow.text.length);
        cursorRef.current = { rowIndex: safeRowIdx, start: pos, end: pos };
        pendingFocusRef.current = { rowId: targetRow.id, start: pos, end: pos };
        const input = inputRefs.current.get(targetRow.id);
        if (input) {
          input.focus({ preventScroll: true });
          input.setSelectionRange(pos, pos);
          setFocusedRowIndex(safeRowIdx);
          if (safeRowIdx >= rows.length - 1) {
            userScrolledAwayRef.current = false;
            scrollToBottom();
          } else {
            input.scrollIntoView({ block: 'nearest' });
          }
          pendingFocusRef.current = null;
        }
      },
    }),
    [rows, onUpdateRows, scrollToBottom, syncRowHeights, selection]
  );

  const syncCursorFromInput = (rowIndex: number, el: HTMLTextAreaElement) => {
    cursorRef.current = {
      rowIndex,
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  };

  const handleTextChange = (
    rowIndex: number,
    rawNewValue: string,
    inputEl: HTMLTextAreaElement
  ) => {
    const newValue = rawNewValue.replace(/\r?\n/g, '');
    // Immediate `/help` command trigger!
    if (isHelpCommand(newValue)) {
      const cleanedRows = rows.map((r, i) => (i === rowIndex ? { ...r, text: '' } : r));
      onUpdateRows(cleanedRows, undefined, false);
      pendingFocusRef.current = { rowId: rows[rowIndex].id, start: 0, end: 0 };
      onOpenHelp();
      return;
    }

    if (isUnitsCommand(newValue)) {
      cursorRef.current = { rowIndex, start: 0, end: 0 };
      const cleanedRows = rows.map((r, i) => (i === rowIndex ? { ...r, text: '' } : r));
      onUpdateRows(cleanedRows, undefined, false);
      onOpenUnits();
      return;
    }

    // Immediate `/char` command trigger (both standalone `/char` and inline e.g. `sin 30/char`)
    const caret = inputEl.selectionStart ?? newValue.length;
    const beforeCaret = newValue.slice(0, caret);
    const afterCaret = newValue.slice(caret);
    if (/\/char$/i.test(beforeCaret) && !/^[A-Za-z0-9_]/.test(afterCaret)) {
      const strippedText = beforeCaret.slice(0, -5) + afterCaret;
      const strippedCaret = caret - 5;
      cursorRef.current = { rowIndex, start: strippedCaret, end: strippedCaret };
      const cleanedRows = rows.map((r, i) => (i === rowIndex ? { ...r, text: strippedText } : r));
      onUpdateRows(cleanedRows, undefined, false);
      onOpenCharPicker();
      return;
    }
    if (isCharCommand(newValue)) {
      cursorRef.current = { rowIndex, start: 0, end: 0 };
      const cleanedRows = rows.map((r, i) => (i === rowIndex ? { ...r, text: '' } : r));
      onUpdateRows(cleanedRows, undefined, false);
      onOpenCharPicker();
      return;
    }

    const prevText = rows[rowIndex].text;
    const spaced = autoSpaceExpression(prevText, newValue, caret, defaultCurrency);
    const finalText = spaced.text;

    const updated = rows.map((r, i) => (i === rowIndex ? { ...r, text: finalText } : r));
    if (spaced.changed) {
      cursorRef.current = { rowIndex, start: spaced.caret, end: spaced.caret };
      pendingFocusRef.current = {
        rowId: rows[rowIndex].id,
        start: spaced.caret,
        end: spaced.caret,
      };
    } else {
      syncCursorFromInput(rowIndex, inputEl);
    }
    onUpdateRows(updated, undefined, true);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>, rowIndex: number) => {
    const internalText = e.clipboardData.getData(ONC_ROWS_CLIPBOARD_MIME);
    const text = internalText || e.clipboardData.getData('text/plain');
    if (!internalText && !text.includes('\n')) return; // Let single-line external paste run natively

    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const currentText = rows[rowIndex].text;
    const before = currentText.slice(0, start);
    const after = currentText.slice(end);

    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const newSegment: SheetRow[] = lines.map((line, i) => {
      if (i === 0) {
        const merged = lines.length === 1 ? before + line + after : before + line;
        const formatted = autoSpaceExpression(before, merged, merged.length, defaultCurrency).text;
        return {
          ...rows[rowIndex],
          text: formatted,
        };
      }
      if (i === lines.length - 1) {
        const merged = line + after;
        const formatted = autoSpaceExpression('', merged, line.length, defaultCurrency).text;
        return { id: makeRowId(), text: formatted };
      }
      const formatted = autoSpaceExpression('', line, line.length, defaultCurrency).text;
      return { id: makeRowId(), text: formatted };
    });

    const nextRows = [...rows.slice(0, rowIndex), ...newSegment, ...rows.slice(rowIndex + 1)];
    const lastInserted = newSegment[newSegment.length - 1];
    const caretPos = lastInserted.text.length - after.length;
    pendingFocusRef.current = { rowId: lastInserted.id, start: caretPos, end: caretPos };
    onUpdateRows(nextRows, undefined, true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>, rowIndex: number) => {
    const el = e.currentTarget;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const currentRow = rows[rowIndex];
    const approxLineHeightPx =
      settings.fontSize === 'sm' ? 19 : settings.fontSize === 'lg' ? 24 : 21;
    const isWrappedRow =
      (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
      el.clientHeight > (parseFloat(getComputedStyle(el).lineHeight) || approxLineHeightPx) * 1.6;

    if (selection.handleRowKeyDown(e, rowIndex, isWrappedRow)) {
      return;
    }

    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (isHelpCommand(currentRow.text)) {
        const cleaned = rows.map((r, i) => (i === rowIndex ? { ...r, text: '' } : r));
        onUpdateRows(cleaned, undefined, false);
        onOpenHelp();
        return;
      }

      if (isUnitsCommand(currentRow.text)) {
        cursorRef.current = { rowIndex, start: 0, end: 0 };
        const cleaned = rows.map((r, i) => (i === rowIndex ? { ...r, text: '' } : r));
        onUpdateRows(cleaned, undefined, false);
        onOpenUnits();
        return;
      }

      if (isCharCommand(currentRow.text)) {
        cursorRef.current = { rowIndex, start: 0, end: 0 };
        const cleaned = rows.map((r, i) => (i === rowIndex ? { ...r, text: '' } : r));
        onUpdateRows(cleaned, undefined, false);
        onOpenCharPicker();
        return;
      }

      // Pressing Enter on an untouched `# ` starter prompt dismisses the empty heading cleanly
      if (rowIndex === 0 && rows.length === 1 && isBareHeadingPrompt(currentRow.text)) {
        pendingFocusRef.current = { rowId: currentRow.id, start: 0, end: 0 };
        onUpdateRows([{ ...currentRow, text: '' }], undefined, false);
        return;
      }

      // Inserting a blank row ABOVE a non-empty row preserves `currentRow.id` and `autoVar` on the expression!
      if (start === 0 && end === 0 && currentRow.text.length > 0) {
        const insertedAbove: SheetRow = { id: makeRowId(), text: '' };
        const nextRows = [
          ...rows.slice(0, rowIndex),
          insertedAbove,
          currentRow,
          ...rows.slice(rowIndex + 1),
        ];
        pendingFocusRef.current = { rowId: currentRow.id, start: 0, end: 0 };
        onUpdateRows(nextRows, undefined, true);
        return;
      }

      const before = currentRow.text.slice(0, start);
      const after = currentRow.text.slice(end);
      const createdRow: SheetRow = { id: makeRowId(), text: after };

      const nextRows = [
        ...rows.slice(0, rowIndex),
        { ...currentRow, text: before },
        createdRow,
        ...rows.slice(rowIndex + 1),
      ];
      pendingFocusRef.current = { rowId: createdRow.id, start: 0, end: 0 };
      onUpdateRows(nextRows, undefined, true);
      return;
    }

    // Single-keystroke Backspace right behind untouched `# ` clears Row 1 cleanly
    if (
      e.key === 'Backspace' &&
      rowIndex === 0 &&
      currentRow.text === '# ' &&
      start === 2 &&
      end === 2
    ) {
      e.preventDefault();
      pendingFocusRef.current = { rowId: currentRow.id, start: 0, end: 0 };
      onUpdateRows(
        rows.map((r, i) => (i === 0 ? { ...r, text: '' } : r)),
        undefined,
        false
      );
      return;
    }

    if (e.key === 'Backspace' && start === 0 && end === 0 && rowIndex > 0) {
      e.preventDefault();
      const prevRow = rows[rowIndex - 1];
      const joinOffset = prevRow.text.length;
      const mergedPrev: SheetRow = {
        ...prevRow,
        text: prevRow.text + currentRow.text,
        autoVar: prevRow.text.trim()
          ? (prevRow.autoVar ?? currentRow.autoVar)
          : (currentRow.autoVar ?? prevRow.autoVar),
      };
      const nextRows = [...rows.slice(0, rowIndex - 1), mergedPrev, ...rows.slice(rowIndex + 1)];
      pendingFocusRef.current = { rowId: mergedPrev.id, start: joinOffset, end: joinOffset };
      onUpdateRows(nextRows, undefined, true);
      return;
    }

    if (
      e.key === 'Delete' &&
      start === currentRow.text.length &&
      end === currentRow.text.length &&
      rowIndex < rows.length - 1
    ) {
      e.preventDefault();
      const nextRow = rows[rowIndex + 1];
      const merged: SheetRow = {
        ...currentRow,
        text: currentRow.text + nextRow.text,
        autoVar: currentRow.text.trim()
          ? (currentRow.autoVar ?? nextRow.autoVar)
          : (nextRow.autoVar ?? currentRow.autoVar),
      };
      const nextRows = [...rows.slice(0, rowIndex), merged, ...rows.slice(rowIndex + 2)];
      pendingFocusRef.current = { rowId: merged.id, start, end: start };
      onUpdateRows(nextRows, undefined, true);
      return;
    }

    const hasNoNavMod = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;

    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && hasNoNavMod) {
      if (e.key === 'ArrowUp' && rowIndex > 0 && (!isWrappedRow || (start === 0 && end === 0))) {
        e.preventDefault();
        const target = rows[rowIndex - 1];
        const pos = Math.min(start, target.text.length);
        pendingFocusRef.current = { rowId: target.id, start: pos, end: pos };
        const input = inputRefs.current.get(target.id);
        if (input) {
          input.focus();
          input.setSelectionRange(pos, pos);
          setFocusedRowIndex(rowIndex - 1);
          cursorRef.current = { rowIndex: rowIndex - 1, start: pos, end: pos };
          pendingFocusRef.current = null;
        }
        return;
      }

      if (
        e.key === 'ArrowDown' &&
        rowIndex < rows.length - 1 &&
        (!isWrappedRow || (start === currentRow.text.length && end === currentRow.text.length))
      ) {
        e.preventDefault();
        const target = rows[rowIndex + 1];
        const pos = Math.min(start, target.text.length);
        const input = inputRefs.current.get(target.id);
        if (input) {
          input.focus();
          input.setSelectionRange(pos, pos);
          setFocusedRowIndex(rowIndex + 1);
          cursorRef.current = { rowIndex: rowIndex + 1, start: pos, end: pos };
        }
        return;
      }
    }

    if (e.key === 'ArrowLeft' && hasNoNavMod && start === 0 && end === 0 && rowIndex > 0) {
      e.preventDefault();
      const target = rows[rowIndex - 1];
      const pos = target.text.length;
      const input = inputRefs.current.get(target.id);
      if (input) {
        input.focus();
        input.setSelectionRange(pos, pos);
        setFocusedRowIndex(rowIndex - 1);
        cursorRef.current = { rowIndex: rowIndex - 1, start: pos, end: pos };
      }
      return;
    }

    if (
      e.key === 'ArrowRight' &&
      hasNoNavMod &&
      start === currentRow.text.length &&
      end === currentRow.text.length &&
      rowIndex < rows.length - 1
    ) {
      e.preventDefault();
      const target = rows[rowIndex + 1];
      const input = inputRefs.current.get(target.id);
      if (input) {
        input.focus();
        input.setSelectionRange(0, 0);
        setFocusedRowIndex(rowIndex + 1);
        cursorRef.current = { rowIndex: rowIndex + 1, start: 0, end: 0 };
      }
    }
  };

  const copyFormattedAnswer = async (evalRow: EvaluatedRow) => {
    if (!evalRow.formatted) return;
    try {
      await navigator.clipboard.writeText(evalRow.formatted);
      setCopiedRowId(evalRow.rowId);
      setLiveStatus(`Copied ${evalRow.formatted}`);
      onNotify(`Copied ${evalRow.formatted}`);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedRowId((prev) => (prev === evalRow.rowId ? null : prev));
        copiedTimerRef.current = null;
      }, 1100);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleAnswerClick = (e: React.MouseEvent, clickedIndex: number, evalRow: EvaluatedRow) => {
    // Alt/Option-click copies the raw formatted value directly
    if (e.altKey) {
      void copyFormattedAnswer(evalRow);
      return;
    }

    const targetCursor =
      insertionTargetRef.current.rowIndex > clickedIndex
        ? insertionTargetRef.current
        : cursorRef.current;
    const { rowIndex: targetRowIndex, start, end } = targetCursor;

    // Enforce: cannot reference backwards into rows at or before the clicked answer!
    if (targetRowIndex <= clickedIndex) {
      setRejectedRowId(evalRow.rowId);
      setLiveStatus('Move cursor to a row below this answer to reference it');
      onNotify('Move cursor to a row below this answer to reference it');
      if (rejectedTimerRef.current !== null) window.clearTimeout(rejectedTimerRef.current);
      rejectedTimerRef.current = window.setTimeout(() => {
        setRejectedRowId((prev) => (prev === evalRow.rowId ? null : prev));
        rejectedTimerRef.current = null;
      }, 500);
      return;
    }

    // Bind a persistent row variable (`ans1`, `ans2`, ...) or use the row's assigned variable
    // so adding or removing rows before/between/after never silently redirects the reference.
    const {
      varToken: varTokenToInsert,
      nextRows,
      nextAutoVarIndex: updatedNextIdx,
    } = resolveClickedAutoVar(rows, evaluatedRows, clickedIndex, evalRow, nextAutoVarIndex);

    const cursorRow = nextRows[targetRowIndex];
    const safeStart = Math.min(start, cursorRow.text.length);
    const safeEnd = Math.min(end, cursorRow.text.length);
    const before = cursorRow.text.slice(0, safeStart);
    const after = cursorRow.text.slice(safeEnd);

    const knownVars = new Set<string>();
    for (let i = 0; i < targetRowIndex; i++) {
      const evRow = evaluatedRows[i];
      if (evRow?.assignedVar) knownVars.add(evRow.assignedVar.toLowerCase());
      if (nextRows[i].autoVar) knownVars.add(nextRows[i].autoVar!.toLowerCase());
    }
    const inserted = buildAnswerInsertText(
      before,
      after,
      varTokenToInsert,
      knownVars,
      defaultCurrency
    );

    const newRowText = before + inserted + after;
    const newCaret = before.length + inserted.length;

    nextRows[targetRowIndex] = {
      ...cursorRow,
      text: newRowText,
    };

    pendingFocusRef.current = {
      rowId: cursorRow.id,
      start: newCaret,
      end: newCaret,
    };

    onUpdateRows(nextRows, updatedNextIdx, true);
  };

  const handleEmptyCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (selection.consumePostDragClick()) return;
    if (e.target !== e.currentTarget) return;
    selection.clearSelection();
    const lastIdx = rows.length - 1;
    const lastRow = rows[lastIdx];
    if (!lastRow) return;

    if (lastRow.text.trim().length === 0) {
      const input = inputRefs.current.get(lastRow.id);
      if (input) {
        const len = lastRow.text.length;
        input.focus();
        input.setSelectionRange(len, len);
        setFocusedRowIndex(lastIdx);
        cursorRef.current = { rowIndex: lastIdx, start: len, end: len };
      }
    } else {
      const newRow: SheetRow = { id: makeRowId(), text: '' };
      pendingFocusRef.current = { rowId: newRow.id, start: 0, end: 0 };
      onUpdateRows([...rows, newRow], undefined, true);
    }
  };

  const latestHandlersRef = useRef({
    rows,
    evaluatedRows,
    handleTextChange,
    handleKeyDown,
    handlePaste,
    handleAnswerClick,
    copyFormattedAnswer,
    onUpdateRows,
    onOpenCharPicker,
    onOpenUnits,
    onOpenHelp,
  });
  latestHandlersRef.current = {
    rows,
    evaluatedRows,
    handleTextChange,
    handleKeyDown,
    handlePaste,
    handleAnswerClick,
    copyFormattedAnswer,
    onUpdateRows,
    onOpenCharPicker,
    onOpenUnits,
    onOpenHelp,
  };

  const registerInputRef = useCallback((rowId: string, el: HTMLTextAreaElement | null) => {
    if (el) inputRefs.current.set(rowId, el);
    else inputRefs.current.delete(rowId);
  }, []);

  const registerRowElRef = useCallback((rowId: string, el: HTMLDivElement | null) => {
    if (el) rowElRefs.current.set(rowId, el);
    else rowElRefs.current.delete(rowId);
  }, []);

  const stableOnRowFocus = useCallback(
    (rowIndex: number, el: HTMLTextAreaElement) => {
      if (selection.bounceRowFocusToSinkIfNeeded()) return;
      setFocusedRowIndex(rowIndex);
      const nextCursor = {
        rowIndex,
        start: el.selectionStart ?? el.value.length,
        end: el.selectionEnd ?? el.value.length,
      };
      cursorRef.current = nextCursor;
      if (
        tabTraversalDirRef.current !== 'backward' ||
        rowIndex >= insertionTargetRef.current.rowIndex
      ) {
        insertionTargetRef.current = nextCursor;
      }
    },
    [selection.bounceRowFocusToSinkIfNeeded]
  );

  const stableOnCursorSync = useCallback((rowIndex: number, el: HTMLTextAreaElement) => {
    const nextCursor = {
      rowIndex,
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
    cursorRef.current = nextCursor;
    if (
      tabTraversalDirRef.current !== 'backward' ||
      rowIndex >= insertionTargetRef.current.rowIndex
    ) {
      insertionTargetRef.current = nextCursor;
    }
  }, []);

  const stableOnTextChange = useCallback(
    (rowIndex: number, value: string, el: HTMLTextAreaElement) => {
      latestHandlersRef.current.handleTextChange(rowIndex, value, el);
    },
    []
  );

  const stableOnKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>, rowIndex: number) => {
      latestHandlersRef.current.handleKeyDown(e, rowIndex);
    },
    []
  );

  const stableOnPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>, rowIndex: number) => {
      latestHandlersRef.current.handlePaste(e, rowIndex);
    },
    []
  );

  const stableOnSeparatorClick = useCallback(
    (rowId: string, textLen: number) => {
      if (selection.isBlockingSeparatorClick()) return;
      const input = inputRefs.current.get(rowId);
      if (input) {
        input.focus();
        input.setSelectionRange(textLen, textLen);
      }
    },
    [selection.isBlockingSeparatorClick]
  );

  const stableOnCommandChipClick = useCallback((rowIndex: number) => {
    const cur = latestHandlersRef.current;
    const row = cur.rows[rowIndex];
    if (!row) return;
    if (isCharCommand(row.text)) {
      cursorRef.current = { rowIndex, start: 0, end: 0 };
      const cleaned = cur.rows.map((r, i) => (i === rowIndex ? { ...r, text: '' } : r));
      cur.onUpdateRows(cleaned, undefined, false);
      cur.onOpenCharPicker();
    } else if (isUnitsCommand(row.text)) {
      cursorRef.current = { rowIndex, start: 0, end: 0 };
      const cleaned = cur.rows.map((r, i) => (i === rowIndex ? { ...r, text: '' } : r));
      cur.onUpdateRows(cleaned, undefined, false);
      cur.onOpenUnits();
    } else {
      cur.onOpenHelp();
    }
  }, []);

  const stableOnAnswerClick = useCallback((e: React.MouseEvent, rowIndex: number) => {
    const cur = latestHandlersRef.current;
    const ev = cur.evaluatedRows[rowIndex];
    if (ev) {
      cur.handleAnswerClick(e, rowIndex, ev);
    }
  }, []);

  const stableOnCopyClick = useCallback((rowIndex: number) => {
    const cur = latestHandlersRef.current;
    const ev = cur.evaluatedRows[rowIndex];
    if (ev) {
      void cur.copyFormattedAnswer(ev);
    }
  }, []);

  return (
    <div
      ref={paneRef}
      id={`tabpanel-${tabId}`}
      role="tabpanel"
      aria-labelledby={`tab-${tabId}`}
      className={[
        'sheet-pane',
        selection.hasMultiSelection ? 'has-multi-selection' : '',
        divider.isDragging ? 'is-resizing-cols' : '',
        divider.isNear ? 'is-near-divider' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ '--answer-pane-width': divider.answerPanePct } as React.CSSProperties}
      onKeyDownCapture={(e) => {
        if (e.key === 'Tab') {
          tabTraversalDirRef.current = e.shiftKey ? 'backward' : 'forward';
        } else {
          tabTraversalDirRef.current = null;
        }
      }}
      onPointerDownCapture={() => {
        tabTraversalDirRef.current = null;
      }}
      onPointerMove={divider.onPanePointerMove}
      onPointerLeave={divider.onPanePointerLeave}
    >
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveStatus}
      </div>
      <textarea
        ref={selection.selectionSinkRef}
        className="sheet-selection-sink"
        aria-hidden="true"
        tabIndex={-1}
        readOnly={false}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        {...selection.sinkProps}
      />
      {!isStarterOnlySheet && (
        <div
          className={`sheet-col-divider ${divider.isDragging ? 'is-dragging' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize answer column"
          aria-valuenow={Math.round(divider.liveRatio * 100)}
          aria-valuetext={`Answer column ${Math.round(divider.liveRatio * 100)}% of sheet width`}
          aria-valuemin={22}
          aria-valuemax={68}
          tabIndex={0}
          title="Drag to resize answer column · Double-click to reset"
          onPointerDown={divider.onDividerPointerDown}
          onDoubleClick={divider.onDividerDoubleClick}
          onKeyDown={divider.onDividerKeyDown}
        />
      )}
      <div
        ref={scrollerRef}
        className="sheet-scroller"
        data-tour-target="sheet"
        onMouseDown={selection.onSheetMouseDown}
        onScroll={(e) => {
          syncScrollFades();
          const el = e.currentTarget;
          userScrolledAwayRef.current = el.scrollTop + el.clientHeight < el.scrollHeight - 8;
        }}
        onClick={handleEmptyCanvasClick}
      >
        <div ref={sheetRowsRef} className="sheet-rows" onClick={handleEmptyCanvasClick}>
          {rows.map((row, idx) => {
            const selBounds = getRowSelectionBounds(selection.multiSelection, idx, row.text.length);
            const isAnswerSelected = isRowAnswerSelected(selBounds, row.text, evaluatedRows[idx]);
            return (
              <SheetRowItem
                key={row.id}
                rowId={row.id}
                rowIndex={idx}
                text={row.text}
                tabId={tabId}
                ev={evaluatedRows[idx]}
                isFocused={focusedRowIndex === idx}
                selStart={selBounds ? selBounds.start : null}
                selEnd={selBounds ? selBounds.end : null}
                selIncludeNewline={selBounds ? selBounds.includeNewline : false}
                isAnswerSelected={isAnswerSelected}
                getCanReference={getCanReference}
                isStarterPlaceholder={idx === 0 && rows.length === 1 && row.text.length === 0}
                isRejected={rejectedRowId === row.id}
                isCopied={copiedRowId === row.id}
                showTourCaret={tourTypingRowId === row.id}
                sheetWidth={sheetWidth}
                answerColRatio={divider.liveRatio}
                settings={settings}
                registerInputRef={registerInputRef}
                registerRowElRef={registerRowElRef}
                onRowFocus={stableOnRowFocus}
                onCursorSync={stableOnCursorSync}
                onTextChange={stableOnTextChange}
                onKeyDown={stableOnKeyDown}
                onPaste={stableOnPaste}
                onSeparatorClick={stableOnSeparatorClick}
                onCommandChipClick={stableOnCommandChipClick}
                onAnswerClick={stableOnAnswerClick}
                onCopyClick={stableOnCopyClick}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface SheetRowItemProps {
  rowId: string;
  rowIndex: number;
  text: string;
  tabId: string;
  ev: EvaluatedRow | undefined;
  isFocused: boolean;
  selStart: number | null;
  selEnd: number | null;
  selIncludeNewline: boolean;
  isAnswerSelected: boolean;
  getCanReference: (rowIndex: number) => boolean;
  isStarterPlaceholder: boolean;
  isRejected: boolean;
  isCopied: boolean;
  showTourCaret: boolean;
  sheetWidth: number;
  answerColRatio: number;
  settings: CalculatorSettings;
  registerInputRef: (rowId: string, el: HTMLTextAreaElement | null) => void;
  registerRowElRef: (rowId: string, el: HTMLDivElement | null) => void;
  onRowFocus: (rowIndex: number, el: HTMLTextAreaElement) => void;
  onCursorSync: (rowIndex: number, el: HTMLTextAreaElement) => void;
  onTextChange: (rowIndex: number, value: string, el: HTMLTextAreaElement) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>, rowIndex: number) => void;
  onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>, rowIndex: number) => void;
  onSeparatorClick: (rowId: string, textLen: number) => void;
  onCommandChipClick: (rowIndex: number) => void;
  onAnswerClick: (e: React.MouseEvent, rowIndex: number) => void;
  onCopyClick: (rowIndex: number) => void;
}

function areEvaluatedRowsEqual(a: EvaluatedRow | undefined, b: EvaluatedRow | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.kind !== b.kind ||
    a.formatted !== b.formatted ||
    a.assignedVar !== b.assignedVar ||
    a.autoVar !== b.autoVar ||
    a.isAutoVarReferenced !== b.isAutoVarReferenced ||
    a.refError !== b.refError
  ) {
    return false;
  }
  const av = a.value;
  const bv = b.value;
  if (av !== bv) {
    if (
      !av ||
      !bv ||
      av.kind !== bv.kind ||
      av.amount !== bv.amount ||
      av.currency !== bv.currency ||
      av.unit !== bv.unit ||
      av.displayBase !== bv.displayBase
    ) {
      return false;
    }
  }
  if (a.highlights !== b.highlights) {
    if (a.highlights.length !== b.highlights.length) return false;
    for (let i = 0; i < a.highlights.length; i++) {
      const ha = a.highlights[i];
      const hb = b.highlights[i];
      if (ha.type !== hb.type || ha.text !== hb.text || ha.category !== hb.category) {
        return false;
      }
    }
  }
  return true;
}

function areSheetRowPropsEqual(prev: SheetRowItemProps, next: SheetRowItemProps): boolean {
  return (
    prev.rowId === next.rowId &&
    prev.rowIndex === next.rowIndex &&
    prev.text === next.text &&
    prev.tabId === next.tabId &&
    prev.isFocused === next.isFocused &&
    prev.selStart === next.selStart &&
    prev.selEnd === next.selEnd &&
    prev.selIncludeNewline === next.selIncludeNewline &&
    prev.isAnswerSelected === next.isAnswerSelected &&
    prev.getCanReference === next.getCanReference &&
    prev.isStarterPlaceholder === next.isStarterPlaceholder &&
    prev.isRejected === next.isRejected &&
    prev.isCopied === next.isCopied &&
    prev.showTourCaret === next.showTourCaret &&
    prev.sheetWidth === next.sheetWidth &&
    prev.answerColRatio === next.answerColRatio &&
    prev.settings.fontSize === next.settings.fontSize &&
    prev.settings.precision === next.settings.precision &&
    prev.settings.thousandsSeparator === next.settings.thousandsSeparator &&
    prev.settings.accessibilityMode === next.settings.accessibilityMode &&
    areEvaluatedRowsEqual(prev.ev, next.ev) &&
    prev.registerInputRef === next.registerInputRef &&
    prev.registerRowElRef === next.registerRowElRef &&
    prev.onRowFocus === next.onRowFocus &&
    prev.onCursorSync === next.onCursorSync &&
    prev.onTextChange === next.onTextChange &&
    prev.onKeyDown === next.onKeyDown &&
    prev.onPaste === next.onPaste &&
    prev.onSeparatorClick === next.onSeparatorClick &&
    prev.onCommandChipClick === next.onCommandChipClick &&
    prev.onAnswerClick === next.onAnswerClick &&
    prev.onCopyClick === next.onCopyClick
  );
}

const SheetRowItem = React.memo(function SheetRowItem({
  rowId,
  rowIndex,
  text,
  tabId,
  ev,
  isFocused,
  selStart,
  selEnd,
  selIncludeNewline,
  isAnswerSelected,
  getCanReference,
  isStarterPlaceholder,
  isRejected,
  isCopied,
  showTourCaret,
  sheetWidth,
  answerColRatio,
  settings,
  registerInputRef,
  registerRowElRef,
  onRowFocus,
  onCursorSync,
  onTextChange,
  onKeyDown,
  onPaste,
  onSeparatorClick,
  onCommandChipClick,
  onAnswerClick,
  onCopyClick,
}: SheetRowItemProps) {
  const isSeparator = ev?.kind === 'separator';
  const isHeading = ev?.kind === 'heading';
  const isMultiSelected = selStart !== null && selEnd !== null;
  const resultLayout =
    ev?.formatted && ev.kind !== 'command'
      ? computeResultDisplay(ev, sheetWidth, answerColRatio, settings)
      : null;

  const handleInputRef = useCallback(
    (el: HTMLTextAreaElement | null) => {
      registerInputRef(rowId, el);
    },
    [registerInputRef, rowId]
  );

  const handleRowElRef = useCallback(
    (el: HTMLDivElement | null) => {
      registerRowElRef(rowId, el);
    },
    [registerRowElRef, rowId]
  );

  const updateResultChipTitle = (btn: HTMLButtonElement) => {
    if (!ev?.formatted || !resultLayout) return;
    btn.title = formatResultChipTitle(
      ev.formatted,
      resultLayout.showExactTip,
      getCanReference(rowIndex),
      ev.assignedVar ?? ev.autoVar ?? 'this answer'
    );
  };

  return (
    <div
      ref={handleRowElRef}
      data-tour-row={rowId}
      className={[
        'calc-row',
        isFocused || showTourCaret ? 'is-focused' : '',
        isMultiSelected ? 'is-multi-selected' : '',
        isSeparator ? 'is-separator-row' : '',
        isHeading ? 'is-heading-row' : '',
        isStarterPlaceholder ? 'is-starter-row' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => {
        if (isSeparator && !isFocused) {
          onSeparatorClick(rowId, text.length);
        }
      }}
    >
      {isSeparator && <div className="visual-separator-rule" aria-hidden="true" />}

      <div
        className={`expr-cell ${isSeparator && !isFocused && !showTourCaret ? 'separator-unfocused' : ''}`}
      >
        <div className="expr-highlight-layer" aria-hidden="true">
          {ev && ev.highlights.length > 0 ? (
            <>
              {renderHighlightedTokens(ev.highlights, selStart, selEnd, selIncludeNewline)}
              {showTourCaret && <span className="tour-typing-caret" />}
              {rowIndex === 0 && isBareHeadingPrompt(text) && (
                <span className="tok-placeholder">
                  {text.endsWith(' ') ? '' : ' '}
                  {`Sheet name (e.g. ${pickSuggestionForTab(tabId)})…`}
                </span>
              )}
            </>
          ) : (
            <>
              {showTourCaret && <span className="tour-typing-caret" />}
              {isMultiSelected && text.length > 0 ? (
                <>
                  {selStart > 0 && <span data-expr-text="true">{text.slice(0, selStart)}</span>}
                  {selEnd > selStart ? (
                    <span className="expr-sel-run">
                      <span data-expr-text="true">{text.slice(selStart, selEnd)}</span>
                    </span>
                  ) : selIncludeNewline ? (
                    <span className="expr-sel-eol-mark" />
                  ) : null}
                  {selEnd < text.length && <span data-expr-text="true">{text.slice(selEnd)}</span>}
                </>
              ) : isMultiSelected && text.length === 0 && selIncludeNewline ? (
                <span className="expr-sel-run">{'\u2002'}</span>
              ) : (
                <span className="tok-placeholder">
                  {isStarterPlaceholder ? (
                    'Type a calculation, /units, /char, or /help…'
                  ) : text.length > 0 ? (
                    <>
                      <span data-expr-text="true">{text}</span>
                      {'\u200B'}
                    </>
                  ) : (
                    '\u200B'
                  )}
                </span>
              )}
            </>
          )}
        </div>

        <textarea
          ref={handleInputRef}
          rows={1}
          className="expr-input"
          value={text}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label={`Line ${rowIndex + 1} expression`}
          aria-invalid={ev?.refError ? true : undefined}
          aria-describedby={ev?.refError ? `ref-err-${rowId}` : undefined}
          onDragStart={(e) => e.preventDefault()}
          onScroll={(e) => {
            if (e.currentTarget.scrollTop !== 0) {
              e.currentTarget.scrollTop = 0;
            }
          }}
          onFocus={(e) => onRowFocus(rowIndex, e.currentTarget)}
          onClick={(e) => onCursorSync(rowIndex, e.currentTarget)}
          onSelect={(e) => onCursorSync(rowIndex, e.currentTarget)}
          onKeyUp={(e) => {
            if (e.key === 'Tab' || e.key === 'Shift') return;
            onCursorSync(rowIndex, e.currentTarget);
          }}
          onChange={(e) => onTextChange(rowIndex, e.target.value, e.currentTarget)}
          onKeyDown={(e) => onKeyDown(e, rowIndex)}
          onPaste={(e) => onPaste(e, rowIndex)}
        />
      </div>

      {!isSeparator && !isHeading && !isStarterPlaceholder && (
        <div className="result-cell">
          {ev?.refError ? (
            <span
              id={`ref-err-${rowId}`}
              role="alert"
              className="result-ref-error"
              title={ev.refError}
            >
              ↑ can’t ref below
            </span>
          ) : ev?.kind === 'command' ? (
            <button
              type="button"
              className="result-chip result-command-chip"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onCommandChipClick(rowIndex)}
            >
              {ev.formatted}
            </button>
          ) : ev?.formatted && resultLayout ? (
            <div
              className={[
                'result-group',
                isAnswerSelected ? 'is-multi-selected' : '',
                isRejected ? 'is-rejected' : '',
                isCopied ? 'is-copied' : '',
                resultLayout.isOverflowing ? 'is-overflowing' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {resultLayout.showBadge ? (
                <span className="var-badge var-badge-ans" title={`Referenced as ${ev.autoVar}`}>
                  {ev.autoVar}
                </span>
              ) : null}

              <button
                type="button"
                className={`result-chip ${resultLayout.showExactTip ? 'is-compacted' : ''}`}
                data-exact-tip={resultLayout.showExactTip ? ev.formatted : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => onAnswerClick(e, rowIndex)}
                onPointerEnter={(e) => updateResultChipTitle(e.currentTarget)}
                onFocus={(e) => updateResultChipTitle(e.currentTarget)}
              >
                <span className="result-value-text">{resultLayout.displayValue}</span>
              </button>

              <button
                type="button"
                className={`copy-mini-btn ${isCopied ? 'is-copied' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onCopyClick(rowIndex)}
                title={
                  isCopied
                    ? 'Copied!'
                    : resultLayout.showExactTip
                      ? `Copy exact value (${ev.formatted})`
                      : 'Copy result to clipboard'
                }
                aria-label={`Copy ${ev.formatted}`}
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  {isCopied ? (
                    <path
                      d="M3 8.5l3 3 7-7"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : (
                    <>
                      <rect
                        x="5.5"
                        y="5.5"
                        width="8"
                        height="8"
                        rx="1.5"
                        stroke="currentColor"
                        strokeWidth="1.4"
                      />
                      <path
                        d="M3.5 10.5H3A1.5 1.5 0 011.5 9V3A1.5 1.5 0 013 1.5h6A1.5 1.5 0 0110.5 3v.5"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                      />
                    </>
                  )}
                </svg>
              </button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}, areSheetRowPropsEqual);
