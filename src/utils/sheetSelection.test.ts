import { describe, expect, it } from 'vitest';
import type { EvaluatedRow, HighlightSpan, SheetRow } from '../types';
import {
  extractSelectedText,
  extractSelectedTextWithAnswers,
  getRowSelectionBounds,
  isRowAnswerSelected,
  normalizeMultiSelection,
  replaceSelectedRange,
  splitHighlightSpans,
  stepSelectionPoint,
} from './sheetSelection';

const sampleRows: SheetRow[] = [
  { id: 'r1', text: '6974+2305' },
  { id: 'r2', text: '150000+27027', autoVar: 'ans1' },
  { id: 'r3', text: '' },
  { id: 'r4', text: '25 EUR to sek' },
];

describe('sheetSelection utilities', () => {
  it('normalizes upward and downward multi-row selections', () => {
    const upward = normalizeMultiSelection({
      anchor: { rowIndex: 3, offset: 6 },
      focus: { rowIndex: 0, offset: 4 },
    });
    expect(upward).toEqual({
      start: { rowIndex: 0, offset: 4 },
      end: { rowIndex: 3, offset: 6 },
    });
  });

  it('extracts multi-row text cleanly across partial, full, and empty rows', () => {
    const text = extractSelectedText(sampleRows, {
      anchor: { rowIndex: 3, offset: 6 },
      focus: { rowIndex: 0, offset: 5 },
    });
    expect(text).toBe('2305\n150000+27027\n\n25 EUR');

    const fullAll = extractSelectedText(sampleRows, {
      anchor: { rowIndex: 0, offset: 0 },
      focus: { rowIndex: 3, offset: sampleRows[3].text.length },
    });
    expect(fullAll).toBe('6974+2305\n150000+27027\n\n25 EUR to sek');
  });

  it('computes per-row selection bounds including newline indicator for non-final rows', () => {
    const sel = {
      anchor: { rowIndex: 0, offset: 4 },
      focus: { rowIndex: 3, offset: 2 },
    };
    expect(getRowSelectionBounds(sel, 0, sampleRows[0].text.length)).toEqual({
      start: 4,
      end: 9,
      includeNewline: true,
    });
    expect(getRowSelectionBounds(sel, 1, sampleRows[1].text.length)).toEqual({
      start: 0,
      end: 12,
      includeNewline: true,
    });
    expect(getRowSelectionBounds(sel, 2, 0)).toEqual({
      start: 0,
      end: 0,
      includeNewline: true,
    });
    expect(getRowSelectionBounds(sel, 3, sampleRows[3].text.length)).toEqual({
      start: 0,
      end: 2,
      includeNewline: false,
    });
  });

  it('splits syntax highlight spans at selection boundaries without altering text', () => {
    const spans: HighlightSpan[] = [
      { type: 'number', text: '25' },
      { type: 'text', text: ' ' },
      { type: 'currency', text: 'EUR', category: 'currency' },
      { type: 'text', text: ' ' },
      { type: 'keyword', text: 'to' },
      { type: 'text', text: ' ' },
      { type: 'currency', text: 'sek', category: 'currency' },
    ];

    const pieces = splitHighlightSpans(spans, 4, 11);
    expect(pieces.map((p) => p.text).join('')).toBe('25 EUR to sek');
    expect(
      pieces
        .filter((p) => p.selected)
        .map((p) => p.text)
        .join('')
    ).toBe('UR to s');
    expect(pieces.find((p) => p.text === 'UR')?.category).toBe('currency');
    expect(pieces.find((p) => p.text === 'E')?.endsOriginalSpan).toBe(false);
    expect(pieces.find((p) => p.text === 'UR')?.endsOriginalSpan).toBe(true);
  });

  it('deletes and replaces multi-row selections with single or multi-line text', () => {
    let nextId = 1;
    const makeId = () => `new-${nextId++}`;

    const deleted = replaceSelectedRange(
      sampleRows,
      { anchor: { rowIndex: 0, offset: 5 }, focus: { rowIndex: 3, offset: 3 } },
      '',
      makeId
    );
    expect(deleted.nextRows).toEqual([{ id: 'r1', text: '6974+EUR to sek' }]);
    expect(deleted.caretRowId).toBe('r1');
    expect(deleted.caretOffset).toBe(5);

    const pasted = replaceSelectedRange(
      sampleRows,
      { anchor: { rowIndex: 1, offset: 6 }, focus: { rowIndex: 3, offset: 2 } },
      ' + 1\n10 * 2',
      makeId
    );
    expect(pasted.nextRows.map((r) => r.text)).toEqual([
      '6974+2305',
      '150000 + 1',
      '10 * 2 EUR to sek',
    ]);
    expect(pasted.caretOffset).toBe(6);
  });

  it('steps selection points across row boundaries cleanly', () => {
    expect(stepSelectionPoint(sampleRows, { rowIndex: 1, offset: 0 }, 'left')).toEqual({
      rowIndex: 0,
      offset: 9,
    });
    expect(stepSelectionPoint(sampleRows, { rowIndex: 0, offset: 9 }, 'right')).toEqual({
      rowIndex: 1,
      offset: 0,
    });
    expect(stepSelectionPoint(sampleRows, { rowIndex: 1, offset: 10 }, 'down', 10)).toEqual({
      rowIndex: 2,
      offset: 0,
    });
    expect(stepSelectionPoint(sampleRows, { rowIndex: 2, offset: 0 }, 'down', 10)).toEqual({
      rowIndex: 3,
      offset: 10,
    });
    expect(stepSelectionPoint(sampleRows, { rowIndex: 1, offset: 12 }, 'paragraphDown')).toEqual({
      rowIndex: 2,
      offset: 0,
    });
    expect(stepSelectionPoint(sampleRows, { rowIndex: 2, offset: 0 }, 'paragraphDown')).toEqual({
      rowIndex: 3,
      offset: 13,
    });
    expect(stepSelectionPoint(sampleRows, { rowIndex: 1, offset: 0 }, 'paragraphUp')).toEqual({
      rowIndex: 0,
      offset: 0,
    });
    expect(stepSelectionPoint(sampleRows, { rowIndex: 3, offset: 13 }, 'wordLeft')).toEqual({
      rowIndex: 3,
      offset: 10,
    });
    expect(stepSelectionPoint(sampleRows, { rowIndex: 3, offset: 0 }, 'wordRight')).toEqual({
      rowIndex: 3,
      offset: 2,
    });
  });

  it('includes answers only for fully selected evaluated rows', () => {
    const evaluated: EvaluatedRow[] = [
      {
        rowId: 'r1',
        lineIndex: 0,
        kind: 'expression',
        value: null,
        formatted: '9 279',
        isLatestAns: false,
        highlights: [],
      },
      {
        rowId: 'r2',
        lineIndex: 1,
        kind: 'expression',
        value: null,
        formatted: '177 027',
        isLatestAns: false,
        highlights: [],
      },
      {
        rowId: 'r3',
        lineIndex: 2,
        kind: 'empty',
        value: null,
        formatted: null,
        isLatestAns: false,
        highlights: [],
      },
      {
        rowId: 'r4',
        lineIndex: 3,
        kind: 'expression',
        value: null,
        formatted: '283.44 SEK',
        isLatestAns: true,
        highlights: [],
      },
    ];

    const partialEnd = {
      anchor: { rowIndex: 0, offset: 0 },
      focus: { rowIndex: 3, offset: 6 },
    };
    expect(extractSelectedTextWithAnswers(sampleRows, evaluated, partialEnd)).toBe(
      '6974+2305 = 9 279\n150000+27027 = 177 027\n\n25 EUR'
    );
    expect(
      isRowAnswerSelected(
        getRowSelectionBounds(partialEnd, 0, sampleRows[0].text.length),
        sampleRows[0].text,
        evaluated[0]
      )
    ).toBe(true);
    expect(
      isRowAnswerSelected(
        getRowSelectionBounds(partialEnd, 3, sampleRows[3].text.length),
        sampleRows[3].text,
        evaluated[3]
      )
    ).toBe(false);

    const fullAll = {
      anchor: { rowIndex: 0, offset: 0 },
      focus: { rowIndex: 3, offset: sampleRows[3].text.length },
    };
    expect(extractSelectedTextWithAnswers(sampleRows, evaluated, fullAll)).toBe(
      '6974+2305 = 9 279\n150000+27027 = 177 027\n\n25 EUR to sek = 283.44 SEK'
    );
  });
});
