import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { CalculatorSettings, EvaluatedRow, FontSizeOption, SheetRow } from '../types';
import { formatCompactCalcValue } from '../engine/evaluator';
import { DEFAULT_ANSWER_COL_RATIO } from '../engine/storage';
import { isBareHeadingPrompt } from '../engine/tabNaming';
import { isCharCommand, isHelpCommand, isUnitsCommand } from '../engine/tokenizer';
import { autoSpaceExpression, buildAnswerInsertText } from '../engine/autoSpace';
import { useColumnDivider } from '../hooks/useColumnDivider';

interface CursorState {
  rowIndex: number;
  start: number;
  end: number;
}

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
  const availPx = sheetWidth * answerColRatio - 44 - badgePx;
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

export const CalculatorSheet = forwardRef<CalculatorSheetHandle, CalculatorSheetProps>(
  (
    {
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
    },
    ref
  ) => {
  const defaultCurrency = settings.defaultCurrency;
  const [focusedRowIndex, setFocusedRowIndex] = useState<number>(Math.max(0, rows.length - 1));
  const [rejectedRowId, setRejectedRowId] = useState<string | null>(null);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);
  const [sheetWidth, setSheetWidth] = useState<number>(490);

  const cursorRef = useRef<CursorState>({
    rowIndex: Math.max(0, rows.length - 1),
    start: rows[rows.length - 1]?.text.length ?? 0,
    end: rows[rows.length - 1]?.text.length ?? 0,
  });

  const inputRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const paneRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRowsRef = useRef<HTMLDivElement>(null);
  const pendingFocusRef = useRef<{ rowId: string; start: number; end: number } | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const rejectedTimerRef = useRef<number | null>(null);
  const syncingHeightsRef = useRef(false);
  const measuredRowTextRef = useRef<Map<string, string>>(new Map());
  const lastLayoutSigRef = useRef<string>('');
  const userScrolledAwayRef = useRef(false);

  const isStarterOnlySheet = rows.length === 1 && rows[0].text.length === 0;
  const divider = useColumnDivider({
    paneRef,
    ratio: settings.answerColRatio ?? DEFAULT_ANSWER_COL_RATIO,
    disabled: isStarterOnlySheet,
    onCommitRatio: onChangeAnswerColRatio,
  });

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (rejectedTimerRef.current !== null) window.clearTimeout(rejectedTimerRef.current);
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
        if (ta.scrollTop !== 0) {
          ta.scrollTop = 0;
        }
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

  useLayoutEffect(() => {
    const widthEl = scrollerRef.current ?? paneRef.current;
    const nextWidth = widthEl ? widthEl.clientWidth || 490 : sheetWidth;
    if (widthEl) {
      setSheetWidth(nextWidth);
    }
    const layoutSig = `${tabId}|${nextWidth}|${Math.round(divider.liveRatio * 1000)}|${settings.fontSize}|${settings.fontWeight}`;
    const layoutChanged = layoutSig !== lastLayoutSigRef.current;
    lastLayoutSigRef.current = layoutSig;

    syncRowHeights(layoutChanged);
    syncScrollFades();

    if (!layoutChanged) return;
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
    settings.fontSize,
    settings.fontWeight,
    syncRowHeights,
    syncScrollFades,
  ]);

  useEffect(() => {
    const pane = paneRef.current;
    const scroller = scrollerRef.current;
    const container = sheetRowsRef.current;
    if (!pane || !scroller || !container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setSheetWidth(scroller.clientWidth || pane.clientWidth || 490);
      syncRowHeights(true);
      syncScrollFades();
    });
    ro.observe(pane);
    ro.observe(scroller);
    ro.observe(container);
    return () => ro.disconnect();
  }, [syncRowHeights, syncScrollFades]);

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
        cursorRef.current = { rowIndex: idx, start: pending.start, end: pending.end };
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
    cursorRef.current = { rowIndex: lastIdx, start: len, end: len };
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
        const nextText = targetRow.text.slice(0, safeStart) + inserted + targetRow.text.slice(safeEnd);
        const nextPos = safeStart + inserted.length;
        const nextRows = rows.map((r, i) => (i === safeRowIdx ? { ...r, text: nextText } : r));
        pendingFocusRef.current = { rowId: targetRow.id, start: nextPos, end: nextPos };
        onUpdateRows(nextRows, undefined, true);
      },
      focusCurrentCursor: () => {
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
    [rows, onUpdateRows, scrollToBottom, syncRowHeights]
  );

  const syncCursorFromInput = (rowIndex: number, el: HTMLTextAreaElement) => {
    cursorRef.current = {
      rowIndex,
      start: el.selectionStart ?? el.value.length,
      end: el.selectionEnd ?? el.value.length,
    };
  };

  const handleTextChange = (rowIndex: number, rawNewValue: string, inputEl: HTMLTextAreaElement) => {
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
      pendingFocusRef.current = { rowId: rows[rowIndex].id, start: spaced.caret, end: spaced.caret };
    } else {
      syncCursorFromInput(rowIndex, inputEl);
    }
    onUpdateRows(updated, undefined, true);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>, rowIndex: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (!text.includes('\n')) return; // Let single-line paste run natively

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

    const nextRows = [
      ...rows.slice(0, rowIndex),
      ...newSegment,
      ...rows.slice(rowIndex + 1),
    ];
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
      const nextRows = [
        ...rows.slice(0, rowIndex - 1),
        mergedPrev,
        ...rows.slice(rowIndex + 1),
      ];
      pendingFocusRef.current = { rowId: mergedPrev.id, start: joinOffset, end: joinOffset };
      onUpdateRows(nextRows, undefined, true);
      return;
    }

    if (e.key === 'Delete' && start === currentRow.text.length && end === currentRow.text.length && rowIndex < rows.length - 1) {
      e.preventDefault();
      const nextRow = rows[rowIndex + 1];
      const merged: SheetRow = {
        ...currentRow,
        text: currentRow.text + nextRow.text,
        autoVar: currentRow.text.trim()
          ? (currentRow.autoVar ?? nextRow.autoVar)
          : (nextRow.autoVar ?? currentRow.autoVar),
      };
      const nextRows = [
        ...rows.slice(0, rowIndex),
        merged,
        ...rows.slice(rowIndex + 2),
      ];
      pendingFocusRef.current = { rowId: merged.id, start, end: start };
      onUpdateRows(nextRows, undefined, true);
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const approxLineHeightPx =
        settings.fontSize === 'sm' ? 19 : settings.fontSize === 'lg' ? 24 : 21;
      const isWrappedRow = el.clientHeight > approxLineHeightPx * 1.6;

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

    if (e.key === 'ArrowLeft' && start === 0 && end === 0 && rowIndex > 0) {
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

    const { rowIndex: targetRowIndex, start, end } = cursorRef.current;

    // Enforce: cannot reference backwards into rows at or before the clicked answer!
    if (targetRowIndex <= clickedIndex) {
      setRejectedRowId(evalRow.rowId);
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
    if (e.target !== e.currentTarget) return;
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

  return (
    <div
      ref={paneRef}
      className={[
        'sheet-pane',
        divider.isDragging ? 'is-resizing-cols' : '',
        divider.isNear ? 'is-near-divider' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ '--answer-pane-width': divider.answerPanePct } as React.CSSProperties}
      onPointerMove={divider.onPanePointerMove}
      onPointerLeave={divider.onPanePointerLeave}
    >
      {!isStarterOnlySheet && (
        <div
          className={`sheet-col-divider ${divider.isDragging ? 'is-dragging' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize answer column"
          aria-valuenow={Math.round(divider.liveRatio * 100)}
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
        role="tabpanel"
        aria-labelledby={`tab-${tabId}`}
        onScroll={(e) => {
          syncScrollFades();
          const el = e.currentTarget;
          userScrolledAwayRef.current = el.scrollTop + el.clientHeight < el.scrollHeight - 8;
        }}
        onClick={handleEmptyCanvasClick}
      >
        <div ref={sheetRowsRef} className="sheet-rows" onClick={handleEmptyCanvasClick}>
          {rows.map((row, idx) => {
            const ev = evaluatedRows[idx];
            const isFocused = focusedRowIndex === idx;
            const isSeparator = ev?.kind === 'separator';
            const isHeading = ev?.kind === 'heading';
            const isStarterPlaceholder = idx === 0 && rows.length === 1 && row.text.length === 0;
            const isRejected = rejectedRowId === row.id;
            const isCopied = copiedRowId === row.id;
            const showTourCaret = tourTypingRowId === row.id;
            const resultLayout =
              ev?.formatted && ev.kind !== 'command'
                ? computeResultDisplay(ev, sheetWidth, divider.liveRatio, settings)
                : null;

            return (
              <div
                key={row.id}
                data-tour-row={row.id}
                className={[
                  'calc-row',
                  isFocused || showTourCaret ? 'is-focused' : '',
                  isSeparator ? 'is-separator-row' : '',
                  isHeading ? 'is-heading-row' : '',
                  isStarterPlaceholder ? 'is-starter-row' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => {
                  if (isSeparator && !isFocused) {
                    const input = inputRefs.current.get(row.id);
                    if (input) {
                      const len = row.text.length;
                      input.focus();
                      input.setSelectionRange(len, len);
                    }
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
                        {ev.highlights.map((span, sIdx) => {
                          const prevChar =
                            span.text.length >= 2
                              ? span.text[span.text.length - 2]
                              : (ev.highlights[sIdx - 1]?.text.slice(-1) ?? '');
                          const nextChar = ev.highlights[sIdx + 1]?.text[0] ?? '';
                          const needsHyphenWbr =
                            span.text.endsWith('-') &&
                            /[A-Za-z0-9]/.test(prevChar) &&
                            /[\d√]/.test(nextChar);
                          return (
                            <React.Fragment key={sIdx}>
                              <span
                                className={`tok tok-${span.type}${span.category ? ` tok-unit-${span.category}` : ''}`}
                              >
                                {span.text}
                              </span>
                              {needsHyphenWbr ? <wbr /> : null}
                            </React.Fragment>
                          );
                        })}
                        {showTourCaret && <span className="tour-typing-caret" />}
                        {idx === 0 && isBareHeadingPrompt(row.text) && (
                          <span className="tok-placeholder">
                            {row.text.endsWith(' ') ? '' : ' '}
                            {`Sheet name (e.g. ${pickSuggestionForTab(tabId)})…`}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        {showTourCaret && <span className="tour-typing-caret" />}
                        <span className="tok-placeholder">
                          {isStarterPlaceholder
                            ? 'Type a calculation, /units, /char, or /help…'
                            : row.text.length > 0
                              ? `${row.text}\u200B`
                              : '\u200B'}
                        </span>
                      </>
                    )}
                  </div>

                  <textarea
                    ref={(el) => {
                      if (el) inputRefs.current.set(row.id, el);
                      else inputRefs.current.delete(row.id);
                    }}
                    rows={1}
                    className="expr-input"
                    value={row.text}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoComplete="off"
                    autoCorrect="off"
                    aria-label={`Line ${idx + 1} expression`}
                    onScroll={(e) => {
                      if (e.currentTarget.scrollTop !== 0) {
                        e.currentTarget.scrollTop = 0;
                      }
                    }}
                    onFocus={(e) => {
                      setFocusedRowIndex(idx);
                      syncCursorFromInput(idx, e.currentTarget);
                    }}
                    onClick={(e) => syncCursorFromInput(idx, e.currentTarget)}
                    onSelect={(e) => syncCursorFromInput(idx, e.currentTarget)}
                    onKeyUp={(e) => syncCursorFromInput(idx, e.currentTarget)}
                    onChange={(e) => handleTextChange(idx, e.target.value, e.currentTarget)}
                    onKeyDown={(e) => handleKeyDown(e, idx)}
                    onPaste={(e) => handlePaste(e, idx)}
                  />
                </div>

                {!isSeparator && !isHeading && !isStarterPlaceholder && (
                  <div className="result-cell">
                    {ev?.refError ? (
                      <span className="result-ref-error" title={ev.refError}>
                        ↑ can’t ref below
                      </span>
                    ) : ev?.kind === 'command' ? (
                      <button
                        type="button"
                        className="result-chip result-command-chip"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          if (isCharCommand(row.text)) {
                            cursorRef.current = { rowIndex: idx, start: 0, end: 0 };
                            const cleaned = rows.map((r, i) => (i === idx ? { ...r, text: '' } : r));
                            onUpdateRows(cleaned, undefined, false);
                            onOpenCharPicker();
                          } else if (isUnitsCommand(row.text)) {
                            cursorRef.current = { rowIndex: idx, start: 0, end: 0 };
                            const cleaned = rows.map((r, i) => (i === idx ? { ...r, text: '' } : r));
                            onUpdateRows(cleaned, undefined, false);
                            onOpenUnits();
                          } else {
                            onOpenHelp();
                          }
                        }}
                      >
                        {ev.formatted}
                      </button>
                    ) : ev?.formatted && resultLayout ? (
                      <div
                        className={[
                          'result-group',
                          isRejected ? 'is-rejected' : '',
                          isCopied ? 'is-copied' : '',
                          resultLayout.isOverflowing ? 'is-overflowing' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                      >
                        {resultLayout.showBadge ? (
                          <span
                            className="var-badge var-badge-ans"
                            title={`Referenced as ${ev.autoVar}`}
                          >
                            {ev.autoVar}
                          </span>
                        ) : null}

                        <button
                          type="button"
                          className={`result-chip ${resultLayout.showExactTip ? 'is-compacted' : ''}`}
                          data-exact-tip={resultLayout.showExactTip ? ev.formatted : undefined}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={(e) => handleAnswerClick(e, idx, ev)}
                          title={
                            resultLayout.showExactTip
                              ? `${ev.formatted} · ${
                                  focusedRowIndex > idx
                                    ? `Click to reference ${ev.assignedVar ?? ev.autoVar ?? 'this answer'} · ⌥Click to copy exact`
                                    : '⌥Click to copy exact'
                                }`
                              : focusedRowIndex > idx
                                ? `Click to reference ${ev.assignedVar ?? ev.autoVar ?? 'this answer'} at cursor · ⌥Click to copy`
                                : 'Move cursor to a row below to reference · ⌥Click to copy'
                          }
                        >
                          <span className="result-value-text">{resultLayout.displayValue}</span>
                        </button>

                        <button
                          type="button"
                          className={`copy-mini-btn ${isCopied ? 'is-copied' : ''}`}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => void copyFormattedAnswer(ev)}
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
          })}
        </div>
      </div>
    </div>
  );
  }
);
CalculatorSheet.displayName = 'CalculatorSheet';
