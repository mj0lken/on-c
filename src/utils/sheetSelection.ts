import type { EvaluatedRow, HighlightSpan, SheetRow } from '../types';

export const ONC_ROWS_CLIPBOARD_MIME = 'application/x-onc-rows';

export interface SheetPoint {
  rowIndex: number;
  offset: number;
}

export interface MultiRowSelection {
  anchor: SheetPoint;
  focus: SheetPoint;
}

export interface NormalizedSelection {
  start: SheetPoint;
  end: SheetPoint;
}

export interface RowSelectionBounds {
  start: number;
  end: number;
  includeNewline: boolean;
}

export interface RenderedHighlightPiece {
  type: HighlightSpan['type'];
  category?: HighlightSpan['category'];
  text: string;
  selected: boolean;
  endsOriginalSpan: boolean;
  originalSpanIndex: number;
}

export function isSamePoint(a: SheetPoint, b: SheetPoint): boolean {
  return a.rowIndex === b.rowIndex && a.offset === b.offset;
}

export function isSameSelection(a: MultiRowSelection | null, b: MultiRowSelection | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return isSamePoint(a.anchor, b.anchor) && isSamePoint(a.focus, b.focus);
}

export function isMultiRowSelection(sel: MultiRowSelection | null): sel is MultiRowSelection {
  return sel !== null && sel.anchor.rowIndex !== sel.focus.rowIndex;
}

export function normalizeMultiSelection(sel: MultiRowSelection): NormalizedSelection {
  const { anchor, focus } = sel;
  if (
    anchor.rowIndex < focus.rowIndex ||
    (anchor.rowIndex === focus.rowIndex && anchor.offset <= focus.offset)
  ) {
    return { start: anchor, end: focus };
  }
  return { start: focus, end: anchor };
}

export function clampPoint(point: SheetPoint, rows: SheetRow[]): SheetPoint {
  if (rows.length === 0) return { rowIndex: 0, offset: 0 };
  const rowIndex = Math.min(Math.max(0, point.rowIndex), rows.length - 1);
  const len = rows[rowIndex]?.text.length ?? 0;
  const offset = Math.min(Math.max(0, point.offset), len);
  return { rowIndex, offset };
}

export function getRowSelectionBounds(
  sel: MultiRowSelection | null,
  rowIndex: number,
  rowLength: number
): RowSelectionBounds | null {
  if (!isMultiRowSelection(sel)) return null;
  const { start, end } = normalizeMultiSelection(sel);
  if (rowIndex < start.rowIndex || rowIndex > end.rowIndex) return null;

  const selStart = rowIndex === start.rowIndex ? Math.min(start.offset, rowLength) : 0;
  const selEnd = rowIndex === end.rowIndex ? Math.min(end.offset, rowLength) : rowLength;
  const includeNewline = rowIndex < end.rowIndex;
  return { start: selStart, end: selEnd, includeNewline };
}

export function isRowAnswerSelected(
  bounds: RowSelectionBounds | null,
  rowText: string,
  ev: EvaluatedRow | undefined
): boolean {
  if (!bounds || !ev?.formatted || ev.kind === 'command' || ev.kind === 'separator') {
    return false;
  }
  const leadingWs = rowText.length - rowText.trimStart().length;
  const trimmedEnd = rowText.trimEnd().length;
  if (trimmedEnd <= leadingWs) return false;
  return bounds.start <= leadingWs && bounds.end >= trimmedEnd;
}

export function extractSelectedText(rows: SheetRow[], sel: MultiRowSelection): string {
  if (rows.length === 0) return '';
  const { start, end } = normalizeMultiSelection(sel);
  const clampedStart = clampPoint(start, rows);
  const clampedEnd = clampPoint(end, rows);

  const lines: string[] = [];
  for (let i = clampedStart.rowIndex; i <= clampedEnd.rowIndex; i++) {
    const text = rows[i]?.text ?? '';
    const from = i === clampedStart.rowIndex ? clampedStart.offset : 0;
    const to = i === clampedEnd.rowIndex ? clampedEnd.offset : text.length;
    lines.push(text.slice(from, to));
  }
  return lines.join('\n');
}

export function extractSelectedTextWithAnswers(
  rows: SheetRow[],
  evaluatedRows: ReadonlyArray<EvaluatedRow | undefined>,
  sel: MultiRowSelection
): string {
  if (rows.length === 0) return '';
  const { start, end } = normalizeMultiSelection(sel);
  const clampedStart = clampPoint(start, rows);
  const clampedEnd = clampPoint(end, rows);

  const lines: string[] = [];
  for (let i = clampedStart.rowIndex; i <= clampedEnd.rowIndex; i++) {
    const text = rows[i]?.text ?? '';
    const from = i === clampedStart.rowIndex ? clampedStart.offset : 0;
    const to = i === clampedEnd.rowIndex ? clampedEnd.offset : text.length;
    const slice = text.slice(from, to);
    const bounds: RowSelectionBounds = {
      start: from,
      end: to,
      includeNewline: i < clampedEnd.rowIndex,
    };
    const ev = evaluatedRows[i];
    if (isRowAnswerSelected(bounds, text, ev) && ev?.formatted) {
      lines.push(`${slice.trimEnd()} = ${ev.formatted}`);
    } else {
      lines.push(slice);
    }
  }
  return lines.join('\n');
}

export function replaceSelectedRange(
  rows: SheetRow[],
  sel: MultiRowSelection,
  replacementText: string,
  makeRowId: () => string,
  formatInsertedLine?: (before: string, merged: string, caret: number) => string
): { nextRows: SheetRow[]; caretRowId: string; caretOffset: number } {
  const { start, end } = normalizeMultiSelection(sel);
  const clampedStart = clampPoint(start, rows);
  const clampedEnd = clampPoint(end, rows);

  const startRow = rows[clampedStart.rowIndex];
  const endRow = rows[clampedEnd.rowIndex];
  const before = startRow.text.slice(0, clampedStart.offset);
  const after = endRow.text.slice(clampedEnd.offset);
  const normalizedReplacement = replacementText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalizedReplacement.split('\n');

  if (lines.length === 1) {
    const inserted = lines[0];
    const mergedText = before + inserted + after;
    const preservedAutoVar = before.trim()
      ? (startRow.autoVar ?? endRow.autoVar)
      : after.trim()
        ? (endRow.autoVar ?? startRow.autoVar)
        : startRow.autoVar;
    const mergedRow: SheetRow = preservedAutoVar
      ? { ...startRow, text: mergedText, autoVar: preservedAutoVar }
      : { id: startRow.id, text: mergedText };

    const nextRows = [
      ...rows.slice(0, clampedStart.rowIndex),
      mergedRow,
      ...rows.slice(clampedEnd.rowIndex + 1),
    ];
    return {
      nextRows,
      caretRowId: mergedRow.id,
      caretOffset: before.length + inserted.length,
    };
  }

  const newSegment: SheetRow[] = lines.map((line, i) => {
    if (i === 0) {
      const merged = before + line;
      const formatted = formatInsertedLine
        ? formatInsertedLine(before, merged, merged.length)
        : merged;
      return before.trim() || line.trim()
        ? { ...startRow, text: formatted }
        : { id: startRow.id, text: formatted };
    }
    if (i === lines.length - 1) {
      const merged = line + after;
      const formatted = formatInsertedLine ? formatInsertedLine('', merged, line.length) : merged;
      return endRow.autoVar && after.trim() && !before.trim()
        ? { id: makeRowId(), text: formatted, autoVar: endRow.autoVar }
        : { id: makeRowId(), text: formatted };
    }
    const formatted = formatInsertedLine ? formatInsertedLine('', line, line.length) : line;
    return { id: makeRowId(), text: formatted };
  });

  const nextRows = [
    ...rows.slice(0, clampedStart.rowIndex),
    ...newSegment,
    ...rows.slice(clampedEnd.rowIndex + 1),
  ];
  const lastInserted = newSegment[newSegment.length - 1];
  const caretOffset = Math.max(0, lastInserted.text.length - after.length);
  return {
    nextRows,
    caretRowId: lastInserted.id,
    caretOffset,
  };
}

export function splitHighlightSpans(
  highlights: HighlightSpan[],
  selStart: number | null,
  selEnd: number | null
): RenderedHighlightPiece[] {
  const hasRange = selStart !== null && selEnd !== null && selEnd > selStart;
  const pieces: RenderedHighlightPiece[] = [];
  let cursor = 0;

  for (let i = 0; i < highlights.length; i++) {
    const span = highlights[i];
    const spanStart = cursor;
    const spanEnd = cursor + span.text.length;
    cursor = spanEnd;

    if (!hasRange || spanEnd <= selStart || spanStart >= selEnd) {
      pieces.push({
        type: span.type,
        category: span.category,
        text: span.text,
        selected: false,
        endsOriginalSpan: true,
        originalSpanIndex: i,
      });
      continue;
    }

    const cutStart = Math.max(spanStart, selStart);
    const cutEnd = Math.min(spanEnd, selEnd);

    if (cutStart > spanStart) {
      pieces.push({
        type: span.type,
        category: span.category,
        text: span.text.slice(0, cutStart - spanStart),
        selected: false,
        endsOriginalSpan: false,
        originalSpanIndex: i,
      });
    }

    if (cutEnd > cutStart) {
      pieces.push({
        type: span.type,
        category: span.category,
        text: span.text.slice(cutStart - spanStart, cutEnd - spanStart),
        selected: true,
        endsOriginalSpan: cutEnd === spanEnd,
        originalSpanIndex: i,
      });
    }

    if (cutEnd < spanEnd) {
      pieces.push({
        type: span.type,
        category: span.category,
        text: span.text.slice(cutEnd - spanStart),
        selected: false,
        endsOriginalSpan: true,
        originalSpanIndex: i,
      });
    }
  }

  return pieces;
}

export type SelectionMoveDirection =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'wordLeft'
  | 'wordRight'
  | 'paragraphUp'
  | 'paragraphDown'
  | 'lineStart'
  | 'lineEnd'
  | 'docStart'
  | 'docEnd';

function isWordChar(ch: string): boolean {
  return /[\p{L}\p{N}_]/u.test(ch);
}

function findPrevWordBoundary(text: string, offset: number): number {
  let i = Math.min(Math.max(0, offset), text.length);
  while (i > 0 && !isWordChar(text[i - 1])) i--;
  while (i > 0 && isWordChar(text[i - 1])) i--;
  return i;
}

function findNextWordBoundary(text: string, offset: number): number {
  let i = Math.min(Math.max(0, offset), text.length);
  while (i < text.length && !isWordChar(text[i])) i++;
  while (i < text.length && isWordChar(text[i])) i++;
  return i;
}

export function stepSelectionPoint(
  rows: SheetRow[],
  point: SheetPoint,
  direction: SelectionMoveDirection,
  preferredCol?: number
): SheetPoint {
  if (rows.length === 0) return { rowIndex: 0, offset: 0 };
  const cur = clampPoint(point, rows);
  const col = preferredCol ?? cur.offset;

  switch (direction) {
    case 'up':
      if (cur.rowIndex === 0) return { rowIndex: 0, offset: 0 };
      return {
        rowIndex: cur.rowIndex - 1,
        offset: Math.min(col, rows[cur.rowIndex - 1].text.length),
      };
    case 'down':
      if (cur.rowIndex >= rows.length - 1) {
        return { rowIndex: rows.length - 1, offset: rows[rows.length - 1].text.length };
      }
      return {
        rowIndex: cur.rowIndex + 1,
        offset: Math.min(col, rows[cur.rowIndex + 1].text.length),
      };
    case 'paragraphUp':
      if (cur.offset > 0) return { rowIndex: cur.rowIndex, offset: 0 };
      if (cur.rowIndex > 0) return { rowIndex: cur.rowIndex - 1, offset: 0 };
      return { rowIndex: 0, offset: 0 };
    case 'paragraphDown':
      if (cur.offset < rows[cur.rowIndex].text.length) {
        return { rowIndex: cur.rowIndex, offset: rows[cur.rowIndex].text.length };
      }
      if (cur.rowIndex < rows.length - 1) {
        return { rowIndex: cur.rowIndex + 1, offset: rows[cur.rowIndex + 1].text.length };
      }
      return { rowIndex: rows.length - 1, offset: rows[rows.length - 1].text.length };
    case 'left':
      if (cur.offset > 0) return { rowIndex: cur.rowIndex, offset: cur.offset - 1 };
      if (cur.rowIndex > 0) {
        return { rowIndex: cur.rowIndex - 1, offset: rows[cur.rowIndex - 1].text.length };
      }
      return cur;
    case 'right':
      if (cur.offset < rows[cur.rowIndex].text.length) {
        return { rowIndex: cur.rowIndex, offset: cur.offset + 1 };
      }
      if (cur.rowIndex < rows.length - 1) {
        return { rowIndex: cur.rowIndex + 1, offset: 0 };
      }
      return cur;
    case 'wordLeft':
      if (cur.offset > 0) {
        return {
          rowIndex: cur.rowIndex,
          offset: findPrevWordBoundary(rows[cur.rowIndex].text, cur.offset),
        };
      }
      if (cur.rowIndex > 0) {
        return { rowIndex: cur.rowIndex - 1, offset: rows[cur.rowIndex - 1].text.length };
      }
      return cur;
    case 'wordRight':
      if (cur.offset < rows[cur.rowIndex].text.length) {
        return {
          rowIndex: cur.rowIndex,
          offset: findNextWordBoundary(rows[cur.rowIndex].text, cur.offset),
        };
      }
      if (cur.rowIndex < rows.length - 1) {
        return { rowIndex: cur.rowIndex + 1, offset: 0 };
      }
      return cur;
    case 'lineStart':
      return { rowIndex: cur.rowIndex, offset: 0 };
    case 'lineEnd':
      return { rowIndex: cur.rowIndex, offset: rows[cur.rowIndex].text.length };
    case 'docStart':
      return { rowIndex: 0, offset: 0 };
    case 'docEnd':
      return { rowIndex: rows.length - 1, offset: rows[rows.length - 1].text.length };
  }
}

export function hitTestOffsetInHighlightLayer(
  hlEl: HTMLElement,
  textLength: number,
  clientX: number,
  clientY: number
): number {
  if (textLength <= 0) return 0;

  const textNodes: Text[] = [];
  const tokenEls = hlEl.querySelectorAll<HTMLElement>('[data-expr-text]');
  for (const el of tokenEls) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (node.nodeValue && node.nodeValue.length > 0) {
        textNodes.push(node as Text);
      }
      node = walker.nextNode();
    }
  }

  if (textNodes.length === 0) {
    const rect = hlEl.getBoundingClientRect();
    return clientX <= rect.left + rect.width / 2 ? 0 : textLength;
  }

  const range = document.createRange();
  const charRects: Array<{ index: number; rect: DOMRect }> = [];
  let globalIndex = 0;

  for (const node of textNodes) {
    const len = node.nodeValue?.length ?? 0;
    for (let i = 0; i < len && globalIndex < textLength; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const rect = range.getBoundingClientRect();
      if (rect.height > 0 || rect.width > 0) {
        charRects.push({ index: globalIndex, rect });
      }
      globalIndex++;
    }
  }

  if (charRects.length === 0) return 0;

  let minDy = Number.POSITIVE_INFINITY;
  for (const item of charRects) {
    const dy =
      clientY >= item.rect.top && clientY <= item.rect.bottom
        ? 0
        : Math.min(Math.abs(clientY - item.rect.top), Math.abs(clientY - item.rect.bottom));
    if (dy < minDy) minDy = dy;
  }

  let bestOffset = 0;
  let bestDx = Number.POSITIVE_INFINITY;
  for (const item of charRects) {
    const dy =
      clientY >= item.rect.top && clientY <= item.rect.bottom
        ? 0
        : Math.min(Math.abs(clientY - item.rect.top), Math.abs(clientY - item.rect.bottom));
    if (dy > minDy + 2) continue;

    const leftDx = Math.abs(clientX - item.rect.left);
    if (leftDx < bestDx) {
      bestDx = leftDx;
      bestOffset = item.index;
    }

    const rightDx = Math.abs(clientX - item.rect.right);
    if (rightDx < bestDx) {
      bestDx = rightDx;
      bestOffset = item.index + 1;
    }
  }

  return Math.min(Math.max(0, bestOffset), textLength);
}
