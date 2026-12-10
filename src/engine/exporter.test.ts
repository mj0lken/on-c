import { describe, expect, it } from 'vitest';
import type { CalculatorTab, EvaluatedRow } from '../types';
import { formatSheetAsCsv, formatSheetAsMarkdown } from './exporter';

function makeTab(lines: string[]): CalculatorTab {
  return {
    id: 'tab-1',
    title: 'Test Sheet',
    nextAutoVarIndex: 1,
    rows: lines.map((text, idx) => ({ id: `r-${idx + 1}`, text })),
  };
}

function makeEval(lines: string[], formatted: Array<string | null> = []): EvaluatedRow[] {
  return lines.map((_, idx) => ({
    rowId: `r-${idx + 1}`,
    lineIndex: idx,
    kind: 'expression',
    value: null,
    formatted: formatted[idx] ?? null,
    isLatestAns: false,
    highlights: [],
  }));
}

describe('formatSheetAsMarkdown', () => {
  it('expands code fence length when rows contain triple backticks', () => {
    const lines = ['10 + 5 // ```injected', '20 * 2 // ````four'];
    const md = formatSheetAsMarkdown(makeTab(lines), makeEval(lines, ['15', '40']), null);
    expect(md).toContain('`````text\n');
    expect(md).toContain('\n`````');
    // Must not close prematurely with a 3-backtick line
    expect(md.split('\n')).not.toContain('```');
  });
});

describe('formatSheetAsCsv', () => {
  it('neutralizes spreadsheet formula triggers while preserving plain negative numbers', () => {
    const lines = [
      '=SUM(1,1)',
      "+cmd|' /C calc'!A0",
      '-2 + 1',
      '@IMPORTXML("https://example.com","//a")',
      '\t=1+1',
      '  =HYPERLINK("https://example.com")',
      '5 - 47.5',
    ];
    const csv = formatSheetAsCsv(
      makeTab(lines),
      makeEval(lines, ['2', '', '-1', '', '', '', '-42.5']),
      '-42.5'
    );
    const rows = csv
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(rows[1]).toBe('1,"\'=SUM(1,1)",2,');
    expect(rows[2]).toContain("'+cmd|");
    expect(rows[3]).toBe("3,'-2 + 1,-1,");
    expect(rows[4]).toContain("'@IMPORTXML");
    expect(rows[5]).toContain("'\t=1+1");
    expect(rows[6]).toContain("'  =HYPERLINK");
    // Plain negative decimal result is preserved without leading quote
    expect(rows[7]).toBe('7,5 - 47.5,-42.5,');
    expect(rows[8]).toBe(',Total,-42.5,');
  });
});
