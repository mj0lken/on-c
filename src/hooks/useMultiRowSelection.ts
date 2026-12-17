import type React from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { autoSpaceExpression } from '../engine/autoSpace';
import type { EvaluatedRow, SheetRow } from '../types';
import {
  extractSelectedText,
  extractSelectedTextWithAnswers,
  hitTestOffsetInHighlightLayer,
  isMultiRowSelection,
  isSameSelection,
  type MultiRowSelection,
  normalizeMultiSelection,
  ONC_ROWS_CLIPBOARD_MIME,
  replaceSelectedRange,
  type SelectionMoveDirection,
  type SheetPoint,
  stepSelectionPoint,
} from '../utils/sheetSelection';

export interface SheetCursorState {
  rowIndex: number;
  start: number;
  end: number;
}

export interface PendingRowFocus {
  rowId: string;
  start: number;
  end: number;
}

interface UseMultiRowSelectionOptions {
  tabId: string;
  rows: SheetRow[];
  evaluatedRows: EvaluatedRow[];
  defaultCurrency: string;
  paneRef: React.RefObject<HTMLDivElement | null>;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  inputRefs: React.RefObject<Map<string, HTMLTextAreaElement>>;
  rowElRefs: React.RefObject<Map<string, HTMLDivElement>>;
  cursorRef: React.RefObject<SheetCursorState>;
  insertionTargetRef: React.RefObject<SheetCursorState>;
  pendingFocusRef: React.RefObject<PendingRowFocus | null>;
  makeRowId: () => string;
  setFocusedRowIndex: React.Dispatch<React.SetStateAction<number>>;
  onUpdateRows: (newRows: SheetRow[], newNextAutoVarIndex?: number, pushHistory?: boolean) => void;
  onNotify: (message: string) => void;
  onLiveStatus: (message: string) => void;
}

export interface MultiRowSelectionController {
  multiSelection: MultiRowSelection | null;
  hasMultiSelection: boolean;
  selectionSinkRef: React.RefObject<HTMLTextAreaElement | null>;
  clearSelection: () => void;
  isBlockingSeparatorClick: () => boolean;
  consumePostDragClick: () => boolean;
  bounceRowFocusToSinkIfNeeded: () => boolean;
  replaceIfActive: (snippet: string) => boolean;
  handleRowKeyDown: (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    rowIndex: number,
    isWrappedRow: boolean
  ) => boolean;
  onSheetMouseDown: (e: React.MouseEvent<HTMLDivElement>) => void;
  sinkProps: {
    onCopy: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
    onCut: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
    onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
    onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
    onBlur: (e: React.FocusEvent<HTMLTextAreaElement>) => void;
  };
}

const AUTOSCROLL_EDGE_PX = 28;

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

function getTextAreaSelectionEndpoints(el: HTMLTextAreaElement): {
  anchor: number;
  focus: number;
} {
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? 0;
  return el.selectionDirection === 'backward'
    ? { anchor: end, focus: start }
    : { anchor: start, focus: end };
}

/**
 * Coordinates cross-row text selection across individual row textareas:
 * - Mouse drag (with auto-scroll and WebKit drag-hijack suppression) & Shift+Click
 * - Platform-native keyboard shortcuts (macOS Cmd/Option vs Win/Linux Ctrl)
 * - Hidden clipboard textarea sink so native Cmd+C / Edit -> Copy / Cmd+X / Cmd+V work in WKWebView
 * - Smart Hybrid clipboard: `expr = answer` in `text/plain`, raw expressions in `application/x-onc-rows`
 */
export function useMultiRowSelection({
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
  onLiveStatus,
}: UseMultiRowSelectionOptions): MultiRowSelectionController {
  const [multiSelection, setMultiSelection] = useState<MultiRowSelection | null>(null);
  const multiSelectionRef = useRef<MultiRowSelection | null>(null);
  multiSelectionRef.current = multiSelection;
  const hasMultiSelection = isMultiRowSelection(multiSelection);

  const selectionSinkRef = useRef<HTMLTextAreaElement>(null);
  const preferredColRef = useRef<number | null>(null);
  const justFinishedMultiDragRef = useRef(false);
  const suppressSinkChangeRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const latestRef = useRef({ rows, evaluatedRows });
  latestRef.current = { rows, evaluatedRows };

  const setSelection = useCallback((next: MultiRowSelection | null) => {
    multiSelectionRef.current = next;
    setMultiSelection(next);
  }, []);

  const clearSelection = useCallback(() => {
    if (multiSelectionRef.current !== null) {
      multiSelectionRef.current = null;
      setMultiSelection(null);
    }
  }, []);

  const scrollRowIntoView = useCallback(
    (rowIndex: number) => {
      const row = latestRef.current.rows[rowIndex];
      if (row) {
        rowElRefs.current.get(row.id)?.scrollIntoView({ block: 'nearest' });
      }
    },
    [rowElRefs]
  );

  const focusSinkWithSelection = useCallback((sel: MultiRowSelection) => {
    const sink = selectionSinkRef.current;
    if (!sink) return;
    const text = extractSelectedTextWithAnswers(
      latestRef.current.rows,
      latestRef.current.evaluatedRows,
      sel
    );
    suppressSinkChangeRef.current = true;
    sink.value = text;
    if (document.activeElement !== sink) {
      sink.focus({ preventScroll: true });
    }
    sink.setSelectionRange(0, text.length);
    suppressSinkChangeRef.current = false;
  }, []);

  const focusRowInputWithRange = useCallback(
    (
      rowIndex: number,
      selStart: number,
      selEnd: number,
      direction: 'forward' | 'backward' | 'none' = 'none'
    ) => {
      const targetRow = latestRef.current.rows[rowIndex];
      if (!targetRow) return;
      const input = inputRefs.current.get(targetRow.id);
      if (!input) return;
      const safeStart = Math.min(Math.max(0, selStart), targetRow.text.length);
      const safeEnd = Math.min(Math.max(0, selEnd), targetRow.text.length);
      input.focus({ preventScroll: true });
      input.setSelectionRange(safeStart, safeEnd, direction);
      input.scrollIntoView({ block: 'nearest' });
      setFocusedRowIndex(rowIndex);
      const nextCursor = { rowIndex, start: safeStart, end: safeEnd };
      cursorRef.current = nextCursor;
      insertionTargetRef.current = nextCursor;
    },
    [cursorRef, inputRefs, insertionTargetRef, setFocusedRowIndex]
  );

  const selectAllRows = useCallback(() => {
    const curRows = latestRef.current.rows;
    if (curRows.length <= 1) return false;
    const lastIdx = curRows.length - 1;
    const allSel: MultiRowSelection = {
      anchor: { rowIndex: 0, offset: 0 },
      focus: { rowIndex: lastIdx, offset: curRows[lastIdx].text.length },
    };
    preferredColRef.current = null;
    setSelection(allSel);
    setFocusedRowIndex(lastIdx);
    return true;
  }, [setFocusedRowIndex, setSelection]);

  const applySelectionEdit = useCallback(
    (
      sel: MultiRowSelection,
      replacementText: string,
      formatLine?: (before: string, merged: string, caret: number) => string
    ) => {
      const { nextRows, caretRowId, caretOffset } = replaceSelectedRange(
        latestRef.current.rows,
        sel,
        replacementText,
        makeRowId,
        formatLine
      );
      pendingFocusRef.current = { rowId: caretRowId, start: caretOffset, end: caretOffset };
      setSelection(null);
      onUpdateRows(nextRows, undefined, true);
    },
    [makeRowId, onUpdateRows, pendingFocusRef, setSelection]
  );

  // Release any active window drag listeners on unmount
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // Clear stale selection whenever the active tab or row array mutates
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally resets selection when tabId or rows change
  useEffect(() => {
    clearSelection();
  }, [tabId, rows, clearSelection]);

  // Keep the hidden clipboard sink synced and selected while multi-row selection is active
  useLayoutEffect(() => {
    if (!isMultiRowSelection(multiSelection)) return;
    focusSinkWithSelection(multiSelection);
    const focusPoint = multiSelection.focus;
    const nextCursor = {
      rowIndex: focusPoint.rowIndex,
      start: focusPoint.offset,
      end: focusPoint.offset,
    };
    cursorRef.current = nextCursor;
    insertionTargetRef.current = nextCursor;
  }, [multiSelection, rows, evaluatedRows, focusSinkWithSelection, cursorRef, insertionTargetRef]);

  const hitTestSheetPoint = useCallback(
    (clientX: number, clientY: number): SheetPoint => {
      const curRows = latestRef.current.rows;
      if (curRows.length === 0) return { rowIndex: 0, offset: 0 };

      let matchedIndex = -1;
      let firstTop = Number.POSITIVE_INFINITY;
      let lastBottom = Number.NEGATIVE_INFINITY;
      let nearestIndex = 0;
      let nearestDy = Number.POSITIVE_INFINITY;

      for (let i = 0; i < curRows.length; i++) {
        const el = rowElRefs.current.get(curRows[i].id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (i === 0) firstTop = rect.top;
        lastBottom = rect.bottom;
        if (clientY >= rect.top && clientY <= rect.bottom) {
          matchedIndex = i;
          break;
        }
        const dy = Math.min(Math.abs(clientY - rect.top), Math.abs(clientY - rect.bottom));
        if (dy < nearestDy) {
          nearestDy = dy;
          nearestIndex = i;
        }
      }

      if (matchedIndex === -1) {
        if (clientY < firstTop) return { rowIndex: 0, offset: 0 };
        if (clientY > lastBottom) {
          const lastIdx = curRows.length - 1;
          return { rowIndex: lastIdx, offset: curRows[lastIdx].text.length };
        }
        matchedIndex = nearestIndex;
      }

      const row = curRows[matchedIndex];
      const hl = rowElRefs.current.get(row.id)?.querySelector<HTMLElement>('.expr-highlight-layer');
      if (!hl) return { rowIndex: matchedIndex, offset: row.text.length };
      return {
        rowIndex: matchedIndex,
        offset: hitTestOffsetInHighlightLayer(hl, row.text.length, clientX, clientY),
      };
    },
    [rowElRefs]
  );

  const onSheetMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, .result-cell, .sheet-col-divider')) return;

      const scroller = scrollerRef.current;
      if (e.target === scroller && scroller) {
        const rect = scroller.getBoundingClientRect();
        if (e.clientX >= rect.left + scroller.clientWidth) return;
      }

      const curRows = latestRef.current.rows;

      // Shift+Click extends selection across rows from current anchor/caret
      if (e.shiftKey) {
        const clickedPoint = hitTestSheetPoint(e.clientX, e.clientY);
        const currentMulti = multiSelectionRef.current;
        const anchor: SheetPoint = isMultiRowSelection(currentMulti)
          ? currentMulti.anchor
          : {
              rowIndex: Math.min(Math.max(0, cursorRef.current.rowIndex), curRows.length - 1),
              offset: cursorRef.current.start,
            };

        if (clickedPoint.rowIndex !== anchor.rowIndex) {
          e.preventDefault();
          window.getSelection()?.removeAllRanges();
          const anchorRow = curRows[anchor.rowIndex];
          const anchorTa = anchorRow ? inputRefs.current.get(anchorRow.id) : undefined;
          anchorTa?.setSelectionRange(anchor.offset, anchor.offset);
          preferredColRef.current = null;
          setSelection({ anchor, focus: clickedPoint });
          setFocusedRowIndex(clickedPoint.rowIndex);
          return;
        }

        if (currentMulti !== null) {
          e.preventDefault();
          setSelection(null);
          focusRowInputWithRange(
            anchor.rowIndex,
            Math.min(anchor.offset, clickedPoint.offset),
            Math.max(anchor.offset, clickedPoint.offset),
            clickedPoint.offset < anchor.offset ? 'backward' : 'forward'
          );
        }
        return;
      }

      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      clearSelection();

      const anchor = hitTestSheetPoint(e.clientX, e.clientY);

      // Collapse existing single-row selection on primary mousedown inside it so WebKit
      // does not hijack an upward/downward drag as an HTML5 text-drag gesture.
      if (
        e.detail === 1 &&
        targetEl instanceof HTMLTextAreaElement &&
        targetEl.classList.contains('expr-input')
      ) {
        const s = targetEl.selectionStart ?? 0;
        const end = targetEl.selectionEnd ?? 0;
        if (s !== end && anchor.offset >= s && anchor.offset <= end) {
          targetEl.setSelectionRange(anchor.offset, anchor.offset);
        }
      }

      let isMultiDrag = false;
      let lastX = e.clientX;
      let lastY = e.clientY;
      let autoScrollRaf: number | null = null;
      const startY = e.clientY;

      const applyPoint = (cx: number, cy: number) => {
        const hover = hitTestSheetPoint(cx, cy);
        if (!isMultiDrag) {
          if (hover.rowIndex === anchor.rowIndex) return;
          isMultiDrag = true;
          window.getSelection()?.removeAllRanges();
          const anchorRow = latestRef.current.rows[anchor.rowIndex];
          const anchorTa = anchorRow ? inputRefs.current.get(anchorRow.id) : undefined;
          anchorTa?.setSelectionRange(anchor.offset, anchor.offset);
          preferredColRef.current = null;
          setSelection({ anchor, focus: hover });
          setFocusedRowIndex(hover.rowIndex);
          return;
        }

        window.getSelection()?.removeAllRanges();
        if (hover.rowIndex === anchor.rowIndex) {
          isMultiDrag = false;
          setSelection(null);
          focusRowInputWithRange(
            anchor.rowIndex,
            Math.min(anchor.offset, hover.offset),
            Math.max(anchor.offset, hover.offset),
            hover.offset < anchor.offset ? 'backward' : 'forward'
          );
          return;
        }

        const nextSel: MultiRowSelection = { anchor, focus: hover };
        if (!isSameSelection(multiSelectionRef.current, nextSel)) {
          setSelection(nextSel);
          setFocusedRowIndex(hover.rowIndex);
        }
      };

      const stopAutoScroll = () => {
        if (autoScrollRaf !== null) {
          window.cancelAnimationFrame(autoScrollRaf);
          autoScrollRaf = null;
        }
      };

      const tickAutoScroll = () => {
        const scrollerEl = scrollerRef.current;
        if (!scrollerEl) {
          autoScrollRaf = null;
          return;
        }
        const rect = scrollerEl.getBoundingClientRect();
        let delta = 0;
        if (lastY < rect.top + AUTOSCROLL_EDGE_PX) {
          delta = -Math.max(
            4,
            Math.ceil(((rect.top + AUTOSCROLL_EDGE_PX - lastY) / AUTOSCROLL_EDGE_PX) * 14)
          );
        } else if (lastY > rect.bottom - AUTOSCROLL_EDGE_PX) {
          delta = Math.max(
            4,
            Math.ceil(((lastY - (rect.bottom - AUTOSCROLL_EDGE_PX)) / AUTOSCROLL_EDGE_PX) * 14)
          );
        }
        if (delta !== 0) {
          const prevTop = scrollerEl.scrollTop;
          scrollerEl.scrollTop = prevTop + delta;
          if (scrollerEl.scrollTop !== prevTop) {
            applyPoint(lastX, lastY);
          }
          autoScrollRaf = window.requestAnimationFrame(tickAutoScroll);
        } else {
          autoScrollRaf = null;
        }
      };

      const cleanup = () => {
        stopAutoScroll();
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        window.removeEventListener('blur', onMouseUp);
        if (dragCleanupRef.current === cleanup) {
          dragCleanupRef.current = null;
        }
      };

      const onMouseMove = (moveEv: MouseEvent) => {
        if ((moveEv.buttons & 1) === 0) {
          onMouseUp();
          return;
        }
        lastX = moveEv.clientX;
        lastY = moveEv.clientY;
        if (isMultiDrag) moveEv.preventDefault();
        applyPoint(lastX, lastY);

        const scrollerEl = scrollerRef.current;
        if (scrollerEl && (isMultiDrag || Math.abs(lastY - startY) > 12)) {
          const rect = scrollerEl.getBoundingClientRect();
          if (lastY < rect.top + AUTOSCROLL_EDGE_PX || lastY > rect.bottom - AUTOSCROLL_EDGE_PX) {
            if (autoScrollRaf === null) {
              autoScrollRaf = window.requestAnimationFrame(tickAutoScroll);
            }
          } else {
            stopAutoScroll();
          }
        }
      };

      const onMouseUp = () => {
        const endedMulti = isMultiDrag || isMultiRowSelection(multiSelectionRef.current);
        cleanup();
        if (endedMulti) {
          justFinishedMultiDragRef.current = true;
          const keepSinkFocused = () => {
            if (isMultiRowSelection(multiSelectionRef.current)) {
              focusSinkWithSelection(multiSelectionRef.current);
            }
          };
          keepSinkFocused();
          window.requestAnimationFrame(() => {
            keepSinkFocused();
            justFinishedMultiDragRef.current = false;
          });
        }
      };

      dragCleanupRef.current = cleanup;
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
      window.addEventListener('blur', onMouseUp);
    },
    [
      clearSelection,
      cursorRef,
      focusRowInputWithRange,
      focusSinkWithSelection,
      hitTestSheetPoint,
      inputRefs,
      scrollerRef,
      setFocusedRowIndex,
      setSelection,
    ]
  );

  const handleRowKeyDown = useCallback(
    (
      e: React.KeyboardEvent<HTMLTextAreaElement>,
      rowIndex: number,
      isWrappedRow: boolean
    ): boolean => {
      const curRows = latestRef.current.rows;
      const currentRow = curRows[rowIndex];
      if (!currentRow) return false;

      const el = e.currentTarget;
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? 0;
      const isMac = isApplePlatform();
      const primaryMod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;

      // Cmd+A (macOS) / Ctrl+A (Win/Linux) selects all rows
      if (primaryMod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        if (selectAllRows()) {
          e.preventDefault();
          el.setSelectionRange(start, start);
          return true;
        }
        return false;
      }

      const beginMulti = (anchorOffset: number, focusPoint: SheetPoint, col: number | null) => {
        e.preventDefault();
        el.setSelectionRange(anchorOffset, anchorOffset);
        preferredColRef.current = col;
        setSelection({ anchor: { rowIndex, offset: anchorOffset }, focus: focusPoint });
        setFocusedRowIndex(focusPoint.rowIndex);
        scrollRowIntoView(focusPoint.rowIndex);
      };

      // Select to top/bottom of sheet:
      // - macOS: Shift+Cmd+ArrowUp / Shift+Cmd+ArrowDown (never Shift+Control+Arrow)
      // - Win/Linux: Shift+Ctrl+Home / Shift+Ctrl+End
      const isSelectDocStart = isMac
        ? e.metaKey && !e.ctrlKey && !e.altKey && e.shiftKey && e.key === 'ArrowUp'
        : e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && e.key === 'Home';
      const isSelectDocEnd = isMac
        ? e.metaKey && !e.ctrlKey && !e.altKey && e.shiftKey && e.key === 'ArrowDown'
        : e.ctrlKey && !e.metaKey && !e.altKey && e.shiftKey && e.key === 'End';

      if ((isSelectDocStart || isSelectDocEnd) && curRows.length > 1) {
        const { anchor } = getTextAreaSelectionEndpoints(el);
        const target: SheetPoint = isSelectDocStart
          ? { rowIndex: 0, offset: 0 }
          : { rowIndex: curRows.length - 1, offset: curRows[curRows.length - 1].text.length };
        if (target.rowIndex !== rowIndex) {
          beginMulti(anchor, target, null);
          return true;
        }
        return false;
      }

      const isParagraphMod = isMac
        ? e.altKey && !e.metaKey && !e.ctrlKey
        : e.ctrlKey && !e.metaKey && !e.altKey;
      const hasNoNavMod = !e.metaKey && !e.ctrlKey && !e.altKey;

      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && (isParagraphMod || hasNoNavMod)) {
        const { anchor, focus } = getTextAreaSelectionEndpoints(el);

        if (isParagraphMod) {
          if (e.shiftKey) {
            if (e.key === 'ArrowUp' && focus === 0 && rowIndex > 0) {
              beginMulti(
                anchor,
                stepSelectionPoint(curRows, { rowIndex, offset: focus }, 'paragraphUp'),
                null
              );
              return true;
            }
            if (
              e.key === 'ArrowDown' &&
              focus === currentRow.text.length &&
              rowIndex < curRows.length - 1
            ) {
              beginMulti(
                anchor,
                stepSelectionPoint(curRows, { rowIndex, offset: focus }, 'paragraphDown'),
                null
              );
              return true;
            }
            return true;
          }

          if (e.key === 'ArrowUp' && start === 0 && end === 0 && rowIndex > 0) {
            e.preventDefault();
            focusRowInputWithRange(rowIndex - 1, 0, 0);
            return true;
          }
          if (
            e.key === 'ArrowDown' &&
            start === currentRow.text.length &&
            end === currentRow.text.length &&
            rowIndex < curRows.length - 1
          ) {
            e.preventDefault();
            const nextLen = curRows[rowIndex + 1].text.length;
            focusRowInputWithRange(rowIndex + 1, nextLen, nextLen);
            return true;
          }
          return true;
        }

        if (e.shiftKey) {
          if (e.key === 'ArrowUp' && rowIndex > 0 && (!isWrappedRow || focus === 0)) {
            beginMulti(
              anchor,
              stepSelectionPoint(curRows, { rowIndex, offset: focus }, 'up', focus),
              focus
            );
            return true;
          }
          if (
            e.key === 'ArrowDown' &&
            rowIndex < curRows.length - 1 &&
            (!isWrappedRow || focus === currentRow.text.length)
          ) {
            beginMulti(
              anchor,
              stepSelectionPoint(curRows, { rowIndex, offset: focus }, 'down', focus),
              focus
            );
            return true;
          }
          return true;
        }
      }

      if (e.key === 'ArrowLeft' && e.shiftKey && (isParagraphMod || hasNoNavMod)) {
        const { anchor, focus } = getTextAreaSelectionEndpoints(el);
        if (focus === 0 && rowIndex > 0) {
          const prevRow = curRows[rowIndex - 1];
          beginMulti(anchor, { rowIndex: rowIndex - 1, offset: prevRow.text.length }, null);
          return true;
        }
      }

      if (e.key === 'ArrowRight' && e.shiftKey && (isParagraphMod || hasNoNavMod)) {
        const { anchor, focus } = getTextAreaSelectionEndpoints(el);
        if (focus === currentRow.text.length && rowIndex < curRows.length - 1) {
          beginMulti(anchor, { rowIndex: rowIndex + 1, offset: 0 }, null);
          return true;
        }
      }

      return false;
    },
    [focusRowInputWithRange, scrollRowIntoView, selectAllRows, setFocusedRowIndex, setSelection]
  );

  const onCopy = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const sel = multiSelectionRef.current;
      if (!isMultiRowSelection(sel)) return;
      const { rows: curRows, evaluatedRows: curEval } = latestRef.current;
      e.preventDefault();
      e.clipboardData.setData('text/plain', extractSelectedTextWithAnswers(curRows, curEval, sel));
      e.clipboardData.setData(ONC_ROWS_CLIPBOARD_MIME, extractSelectedText(curRows, sel));
      const { start, end } = normalizeMultiSelection(sel);
      const msg = `Copied ${end.rowIndex - start.rowIndex + 1} lines`;
      onLiveStatus(msg);
      onNotify(msg);
    },
    [onLiveStatus, onNotify]
  );

  const onCut = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const sel = multiSelectionRef.current;
      if (!isMultiRowSelection(sel)) return;
      const { rows: curRows, evaluatedRows: curEval } = latestRef.current;
      e.preventDefault();
      e.clipboardData.setData('text/plain', extractSelectedTextWithAnswers(curRows, curEval, sel));
      e.clipboardData.setData(ONC_ROWS_CLIPBOARD_MIME, extractSelectedText(curRows, sel));
      suppressSinkChangeRef.current = true;
      const { start, end } = normalizeMultiSelection(sel);
      applySelectionEdit(sel, '');
      const msg = `Cut ${end.rowIndex - start.rowIndex + 1} lines`;
      onLiveStatus(msg);
      onNotify(msg);
      window.requestAnimationFrame(() => {
        suppressSinkChangeRef.current = false;
      });
    },
    [applySelectionEdit, onLiveStatus, onNotify]
  );

  const onPaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const sel = multiSelectionRef.current;
      if (!isMultiRowSelection(sel)) return;
      e.preventDefault();
      const pasted =
        e.clipboardData.getData(ONC_ROWS_CLIPBOARD_MIME) || e.clipboardData.getData('text/plain');
      suppressSinkChangeRef.current = true;
      applySelectionEdit(
        sel,
        pasted,
        (before, merged, caret) => autoSpaceExpression(before, merged, caret, defaultCurrency).text
      );
      window.requestAnimationFrame(() => {
        suppressSinkChangeRef.current = false;
      });
    },
    [applySelectionEdit, defaultCurrency]
  );

  const onChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      if (suppressSinkChangeRef.current) return;
      if (e.nativeEvent instanceof InputEvent && e.nativeEvent.isComposing) return;
      const sel = multiSelectionRef.current;
      if (!isMultiRowSelection(sel)) return;
      applySelectionEdit(sel, e.currentTarget.value);
    },
    [applySelectionEdit]
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      const sel = multiSelectionRef.current;
      if (!isMultiRowSelection(sel)) return;
      const isMac = isApplePlatform();
      const primaryMod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;

      if (primaryMod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAllRows();
        return;
      }

      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        applySelectionEdit(sel, '');
        return;
      }

      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
        e.preventDefault();
        applySelectionEdit(sel, '\n');
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        setSelection(null);
        focusRowInputWithRange(sel.focus.rowIndex, sel.focus.offset, sel.focus.offset);
        return;
      }

      const isNavKey =
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Home' ||
        e.key === 'End';
      if (!isNavKey) return;

      // On macOS, Control+Arrow / Shift+Control+Arrow is not a document-selection shortcut
      if (isMac && e.ctrlKey && !e.metaKey) return;
      e.preventDefault();

      if (e.shiftKey) {
        let dir: SelectionMoveDirection;
        if (e.key === 'ArrowUp') {
          dir = isMac
            ? e.metaKey
              ? 'docStart'
              : e.altKey
                ? 'paragraphUp'
                : 'up'
            : e.ctrlKey
              ? 'paragraphUp'
              : 'up';
        } else if (e.key === 'ArrowDown') {
          dir = isMac
            ? e.metaKey
              ? 'docEnd'
              : e.altKey
                ? 'paragraphDown'
                : 'down'
            : e.ctrlKey
              ? 'paragraphDown'
              : 'down';
        } else if (e.key === 'ArrowLeft') {
          dir = isMac
            ? e.metaKey
              ? 'lineStart'
              : e.altKey
                ? 'wordLeft'
                : 'left'
            : e.ctrlKey
              ? 'wordLeft'
              : 'left';
        } else if (e.key === 'ArrowRight') {
          dir = isMac
            ? e.metaKey
              ? 'lineEnd'
              : e.altKey
                ? 'wordRight'
                : 'right'
            : e.ctrlKey
              ? 'wordRight'
              : 'right';
        } else if (e.key === 'Home') {
          dir = (isMac ? e.metaKey : e.ctrlKey) ? 'docStart' : 'lineStart';
        } else {
          dir = (isMac ? e.metaKey : e.ctrlKey) ? 'docEnd' : 'lineEnd';
        }

        if (dir === 'up' || dir === 'down') {
          if (preferredColRef.current === null) preferredColRef.current = sel.focus.offset;
        } else {
          preferredColRef.current = null;
        }

        const nextFocus = stepSelectionPoint(
          latestRef.current.rows,
          sel.focus,
          dir,
          preferredColRef.current ?? undefined
        );

        if (nextFocus.rowIndex === sel.anchor.rowIndex) {
          setSelection(null);
          focusRowInputWithRange(
            sel.anchor.rowIndex,
            Math.min(sel.anchor.offset, nextFocus.offset),
            Math.max(sel.anchor.offset, nextFocus.offset),
            nextFocus.offset < sel.anchor.offset ? 'backward' : 'forward'
          );
        } else {
          setSelection({ anchor: sel.anchor, focus: nextFocus });
          setFocusedRowIndex(nextFocus.rowIndex);
          scrollRowIntoView(nextFocus.rowIndex);
        }
        return;
      }

      const { start, end } = normalizeMultiSelection(sel);
      const target = e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'Home' ? start : end;
      setSelection(null);
      focusRowInputWithRange(target.rowIndex, target.offset, target.offset);
    },
    [
      applySelectionEdit,
      focusRowInputWithRange,
      scrollRowIntoView,
      selectAllRows,
      setFocusedRowIndex,
      setSelection,
    ]
  );

  const onBlur = useCallback(
    (e: React.FocusEvent<HTMLTextAreaElement>) => {
      const nextTarget = e.relatedTarget as HTMLElement | null;
      if (nextTarget && !paneRef.current?.contains(nextTarget)) {
        clearSelection();
      }
    },
    [clearSelection, paneRef]
  );

  const replaceIfActive = useCallback(
    (snippet: string): boolean => {
      const active = multiSelectionRef.current;
      if (!isMultiRowSelection(active)) return false;
      applySelectionEdit(active, snippet);
      return true;
    },
    [applySelectionEdit]
  );

  const isBlockingSeparatorClick = useCallback(
    () => justFinishedMultiDragRef.current || multiSelectionRef.current !== null,
    []
  );

  const consumePostDragClick = useCallback(() => {
    if (!justFinishedMultiDragRef.current) return false;
    justFinishedMultiDragRef.current = false;
    return true;
  }, []);

  const bounceRowFocusToSinkIfNeeded = useCallback(() => {
    if (justFinishedMultiDragRef.current && isMultiRowSelection(multiSelectionRef.current)) {
      const sink = selectionSinkRef.current;
      if (sink) {
        sink.focus({ preventScroll: true });
        sink.setSelectionRange(0, sink.value.length);
      }
      return true;
    }
    return false;
  }, []);

  return {
    multiSelection,
    hasMultiSelection,
    selectionSinkRef,
    clearSelection,
    isBlockingSeparatorClick,
    consumePostDragClick,
    bounceRowFocusToSinkIfNeeded,
    replaceIfActive,
    handleRowKeyDown,
    onSheetMouseDown,
    sinkProps: { onCopy, onCut, onPaste, onChange, onKeyDown, onBlur },
  };
}
