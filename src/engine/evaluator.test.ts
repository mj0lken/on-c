import { describe, expect, it } from 'vitest';
import type { CalculatorSettings, CalculatorTab, SheetRow } from '../types';
import { getInitialRates } from './currencies';
import {
  computeSheetTotalText,
  evaluateSheet,
  formatCompactCalcValue,
  SheetEvalSession,
} from './evaluator';
import { highlightLine } from './tokenizer';
import {
  createArchivedTab,
  getArchiveExpiresEpochMs,
  getArchiveStatusInfo,
  isArchiveEntryExpired,
  isTabWorthArchiving,
  pruneExpiredArchives,
} from './archive';
import {
  createFreshSheetTab,
  deriveAutoTabTitle,
  generateUniqueShortCode,
  isBareHeadingPrompt,
  normalizeLoadedTabs,
  resolveTabTitle,
} from './tabNaming';
import {
  buildExportFilename,
  formatSheetAsCsv,
  formatSheetAsMarkdown,
  formatSheetForClipboard,
} from './exporter';
import {
  createStarterTabs,
  DEFAULT_SETTINGS,
  deriveCalcThemeFromPageTheme,
  derivePageThemeFromCalcTheme,
  loadPageTheme,
  loadSavedAppSize,
  resolveEffectiveScheme,
} from './storage';
import { TOUR_SPEED } from '../hooks/useLiveTutorial';
import {
  buildReleasePageUrl,
  formatCheckedAgo,
  normalizeMockUpdateVersion,
  resolveInitialAppVersion,
  UPDATE_CHECK_INTERVAL_MS,
} from '../hooks/useAppUpdater';
import {
  getAppRouteHref,
  getHomeRouteHref,
  isAppRouteLocation,
  normalizeBasePrefix,
} from './routing';

const defaultSettings: CalculatorSettings = {
  theme: 'light',
  precision: 4,
  defaultCurrency: 'USD',
  angleUnit: 'deg',
  thousandsSeparator: 'comma',
  fontSize: 'md',
  fontWeight: 'thick',
  fontDepth: true,
  answerColRatio: 0.36,
  showMenuBarIcon: true,
  archiveRetentionDays: 30,
};

const fixedRates = {
  ...getInitialRates().rates,
  USD: 1,
  EUR: 0.9,
  SEK: 10,
  CAD: 1.4,
  JPY: 150,
};

function makeRows(lines: Array<string | { text: string; autoVar?: string }>): SheetRow[] {
  return lines.map((entry, idx) =>
    typeof entry === 'string'
      ? { id: `r${idx + 1}`, text: entry }
      : { id: `r${idx + 1}`, text: entry.text, autoVar: entry.autoVar }
  );
}

describe('on/c Numi evaluation engine', () => {
  it('chains TI-style ans dynamically line by line', () => {
    const rows = makeRows(['1+2', 'ans+4', 'ans+5']);
    const res = evaluateSheet(rows, defaultSettings, fixedRates);

    expect(res[0].formatted).toBe('3');
    expect(res[0].isLatestAns).toBe(false);

    expect(res[1].formatted).toBe('7');
    expect(res[1].isLatestAns).toBe(false);

    expect(res[2].formatted).toBe('12');
    expect(res[2].isLatestAns).toBe(true);
  });

  it('treats --- as purely visual separator without affecting ans or sum', () => {
    const rows = makeRows(['10 + 5', '---', 'ans * 2', '-----', 'sum']);
    const res = evaluateSheet(rows, defaultSettings, fixedRates);

    expect(res[0].formatted).toBe('15');
    expect(res[1].kind).toBe('separator');
    expect(res[1].formatted).toBeNull();
    expect(res[2].formatted).toBe('30');
    expect(res[3].kind).toBe('separator');
    expect(res[4].formatted).toBe('45');
  });

  it('allows referencing older row autoVar (ans1) below it, marks isAutoVarReferenced accurately, and blocks earlier refs', () => {
    const validRows = makeRows([{ text: '1 + 2', autoVar: 'ans1' }, 'ans + 4', 'ans + ans1']);
    const validRes = evaluateSheet(validRows, defaultSettings, fixedRates);
    expect(validRes[0].formatted).toBe('3');
    expect(validRes[0].isAutoVarReferenced).toBe(true);
    expect(validRes[1].formatted).toBe('7');
    expect(validRes[1].isAutoVarReferenced).toBe(false);
    expect(validRes[2].formatted).toBe('10');

    // Unreferenced autoVar is marked false so no stale badge is shown
    const unrefRows = makeRows([{ text: '1 + 2', autoVar: 'ans1' }, '5 * 5']);
    const unrefRes = evaluateSheet(unrefRows, defaultSettings, fixedRates);
    expect(unrefRes[0].isAutoVarReferenced).toBe(false);

    const invalidRows = makeRows(['ans2 + 10', '5 * 5', { text: '100', autoVar: 'ans2' }]);
    const invalidRes = evaluateSheet(invalidRows, defaultSettings, fixedRates);
    expect(invalidRes[0].value).toBeNull();
    expect(invalidRes[0].refError).toContain('ans2');
    expect(invalidRes[2].formatted).toBe('100');
    expect(invalidRes[2].isAutoVarReferenced).toBe(false);
  });

  it('evaluates currencies, symbols, mixed-currency math, and conversions', () => {
    const rows = makeRows([
      '$100 in EUR',
      '500 SEK in USD',
      '$30 CAD + 10 USD in CAD',
      '$30 CAD + 10 USD',
      'Flight: $420',
      'Discounted: ans - 10% discount',
    ]);
    const res = evaluateSheet(rows, defaultSettings, fixedRates);
    expect(res[0].formatted).toBe('€90');
    expect(res[1].formatted).toBe('$50');
    expect(res[2].formatted).toBe('CA$44');
    expect(res[3].formatted).toBe('$31.4286');
    expect(res[4].formatted).toBe('$420');
    expect(res[5].formatted).toBe('$378');
  });

  it('auto-converts bare currency expressions to defaultCurrency while respecting explicit targets', () => {
    const sekSettings: CalculatorSettings = {
      ...defaultSettings,
      precision: 2,
      thousandsSeparator: 'space',
      defaultCurrency: 'SEK',
    };
    const rows = makeRows([
      '30EUR',
      '30EUR * 2',
      '10% off 30EUR',
      '25EUR to usd',
      'ans * 2',
      '30EUR in EUR',
      '500 kr',
    ]);
    const res = evaluateSheet(rows, sekSettings, fixedRates);
    // fixedRates: EUR=0.9, SEK=10, USD=1 -> 30 EUR = (30 / 0.9) * 10 = 333.3333 SEK
    expect(res[0].formatted).toBe('333.33 SEK');
    expect(res[1].formatted).toBe('666.67 SEK');
    expect(res[2].formatted).toBe('300 SEK');
    // Explicit target USD stays USD, and chained ans keeps USD
    expect(res[3].formatted).toBe('$27.78');
    expect(res[4].formatted).toBe('$55.56');
    // Explicit same-currency escape hatch stays EUR
    expect(res[5].formatted).toBe('€30');
    // Local currency stays in SEK
    expect(res[6].formatted).toBe('500 SEK');
  });

  it('formats large answers compactly for display without altering exact formatted values', () => {
    const sekSettings: CalculatorSettings = {
      ...defaultSettings,
      precision: 2,
      thousandsSeparator: 'space',
      defaultCurrency: 'SEK',
    };
    expect(
      formatCompactCalcValue(
        { kind: 'currency', amount: 22_481_467_602.93, currency: 'SEK' },
        sekSettings
      )
    ).toBe('22.48B SEK');
    expect(
      formatCompactCalcValue({ kind: 'currency', amount: 1_500_000, currency: 'USD' }, sekSettings)
    ).toBe('$1.5M');
    expect(formatCompactCalcValue({ kind: 'number', amount: 1_390_000 }, sekSettings)).toBe(
      '1.39M'
    );
    expect(formatCompactCalcValue({ kind: 'number', amount: 420 }, sekSettings)).toBeNull();
  });

  it('evaluates Numi percentage expressions and variables', () => {
    const rows = makeRows([
      '20% of 300',
      '10% off $37.99',
      '40 as a % of 200',
      'tax = 15%',
      'subtotal = $200',
      'subtotal + tax',
    ]);
    const res = evaluateSheet(rows, defaultSettings, fixedRates);
    expect(res[0].formatted).toBe('60');
    expect(res[1].formatted).toBe('$34.191');
    expect(res[2].formatted).toBe('20%');
    expect(res[3].formatted).toBe('15%');
    expect(res[4].formatted).toBe('$200');
    expect(res[5].formatted).toBe('$230');
  });

  it('evaluates physical units, compound units, and temperatures', () => {
    const rows = makeRows([
      '20 inches in cm',
      '6 ft 2 in cm',
      '1.5 GB in MB',
      '100 C in F',
      '32 °F to °C',
    ]);
    const res = evaluateSheet(rows, defaultSettings, fixedRates);
    expect(res[0].formatted).toBe('50.8 cm');
    expect(res[1].formatted).toBe('187.96 cm');
    expect(res[2].formatted).toBe('1,500 MB');
    expect(res[3].formatted).toBe('212 °F');
    expect(res[4].formatted).toBe('0 °C');
  });

  it('evaluates math operators, trig, logs, factorials, bitwise, and numeral bases', () => {
    const rows = makeRows([
      '2^3^2',
      '5! + sqrt 16',
      'sin 30',
      'cos(0 rad)',
      'log(1000) + ln(e)',
      '0xFF in dec',
      '255 in hex',
      '0b1100 & 0b1010 in bin',
      '4 << 2',
      '10 mod 3',
      'gcd(48, 18)',
      'nCr(10, 3)',
    ]);
    const res = evaluateSheet(rows, defaultSettings, fixedRates);
    expect(res[0].formatted).toBe('512');
    expect(res[1].formatted).toBe('124');
    expect(res[2].formatted).toBe('0.5');
    expect(res[3].formatted).toBe('1');
    expect(res[4].formatted).toBe('4');
    expect(res[5].formatted).toBe('255');
    expect(res[6].formatted).toBe('0xFF');
    expect(res[7].formatted).toBe('0b1000');
    expect(res[8].formatted).toBe('16');
    expect(res[9].formatted).toBe('1');
    expect(res[10].formatted).toBe('6');
    expect(res[11].formatted).toBe('120');
  });

  it('preserves exact line text across syntax highlight spans', () => {
    const lines = [
      'Price: $1,250.50 + 20% // incl VAT',
      '---',
      '# Q4 Summary',
      'ans + ans1 * sin(45°)',
      '/help',
    ];
    const res = evaluateSheet(makeRows(lines), defaultSettings, fixedRates);
    res.forEach((r, idx) => {
      const joined = r.highlights.map((h) => h.text).join('');
      expect(joined).toBe(lines[idx]);
    });
  });

  it('handles natural-language descriptive words like Numi (e.g. 2 singel + 0.7 gul)', () => {
    const rows = makeRows(['2 singel + 0.7 gul + 0.7 vitsvart', 'har 32', 'typoVar + 5']);
    const res = evaluateSheet(rows, defaultSettings, fixedRates);
    expect(res[0].formatted).toBe('3.4');
    expect(res[1].formatted).toBe('32');
    expect(res[2].formatted).toBeNull();
  });

  it('evaluates quick-insert math symbols (°, √, ∛, ², ³, ‰, ⊕) and preserves m² area units', () => {
    const rows = makeRows(['12²', '4³', '∛27', '25‰ of 1000', 'sin 30°', '10 m² in sq ft']);
    const res = evaluateSheet(rows, defaultSettings, fixedRates);
    expect(res[0].formatted).toBe('144');
    expect(res[1].formatted).toBe('64');
    expect(res[2].formatted).toBe('3');
    expect(res[3].formatted).toBe('25');
    expect(res[4].formatted).toBe('0.5');
    expect(res[5].formatted).toBe('107.6391 ft²');
  });

  it('archives non-empty closed tabs and prunes according to 7d / 30d / 90d retention', () => {
    const blankDefaultTab: CalculatorTab = {
      id: 't-blank',
      title: 'Sheet 2',
      nextAutoVarIndex: 1,
      rows: [{ id: 'r1', text: '   ' }],
    };
    const populatedTab: CalculatorTab = {
      id: 't-budget',
      title: 'Trip Budget',
      nextAutoVarIndex: 2,
      rows: [
        { id: 'r1', text: 'Flight: $420' },
        { id: 'r2', text: 'Hotel: 280 EUR in USD' },
      ],
    };

    expect(isTabWorthArchiving(blankDefaultTab)).toBe(false);
    expect(isTabWorthArchiving(populatedTab)).toBe(true);

    const t0 = Date.parse('2026-05-01T12:00:00Z');
    const archived = createArchivedTab(populatedTab, t0);

    // Immediately after archiving with 30-day retention
    const freshInfo = getArchiveStatusInfo(archived, 30, t0);
    expect(freshInfo.isExpired).toBe(false);
    expect(freshInfo.nonEmptyLineCount).toBe(2);
    expect(freshInfo.previewText).toContain('Flight: $420');
    expect(freshInfo.remainingText).toContain('30');
    expect(freshInfo.isoRemaining).toBe('P30D');

    // 10 days later: expired under 7d, still active under 30d and 90d
    const tPlus10d = Date.parse('2026-05-11T12:00:00Z');
    expect(pruneExpiredArchives([archived], 7, tPlus10d)).toHaveLength(0);
    expect(pruneExpiredArchives([archived], 30, tPlus10d)).toHaveLength(1);
    expect(pruneExpiredArchives([archived], 90, tPlus10d)).toHaveLength(1);

    // 45 days later: expired under 7d and 30d, still active under 90d
    const tPlus45d = Date.parse('2026-06-15T12:00:00Z');
    expect(pruneExpiredArchives([archived], 30, tPlus45d)).toHaveLength(0);
    expect(pruneExpiredArchives([archived], 90, tPlus45d)).toHaveLength(1);

    // 20 minutes before 30-day expiry: still active (not truncated early to 0 hours)
    const t20MinLeft = Date.parse('2026-05-31T11:40:00Z');
    const finalHourInfo = getArchiveStatusInfo(archived, 30, t20MinLeft);
    expect(finalHourInfo.isExpired).toBe(false);
    expect(finalHourInfo.remainingText).toContain('20');
  });

  it('generates collision-free 3-char IDs and auto-titles tabs from Line 1 # Heading or Label:', () => {
    const code1 = generateUniqueShortCode();
    const code2 = generateUniqueShortCode([{ shortCode: code1, title: code1 }]);
    expect(code1).toMatch(/^#[2-9bcdfghjkmnpqrstvwxyz]{3}$/);
    expect(code2).toMatch(/^#[2-9bcdfghjkmnpqrstvwxyz]{3}$/);
    expect(code2).not.toBe(code1);

    // Line 1 `# Heading` auto-titles the tab
    expect(deriveAutoTabTitle(makeRows(['# Trip Budget // draft', '420 + 280']))).toBe(
      'Trip Budget'
    );

    // Line 1 `Label: <expr>` auto-titles the tab
    expect(deriveAutoTabTitle(makeRows(['Monthly Rent: $1,850', 'ans * 12']))).toBe('Monthly Rent');

    // Plain math on Line 1 keeps shortCode fallback even if a later row has a label
    expect(deriveAutoTabTitle(makeRows(['1 + 2', '---', 'Flight: $420']))).toBeNull();
    expect(resolveTabTitle(makeRows(['1 + 2']), '#k4m', undefined, false)).toBe('#k4m');

    // Custom manual title overrides auto-title until cleared
    expect(resolveTabTitle(makeRows(['# Trip Budget']), '#k4m', 'Q4 Taxes', true)).toBe('Q4 Taxes');

    // Migrates duplicate legacy `Sheet 2` tabs to unique 3-char IDs or Line-1 titles
    const migrated = normalizeLoadedTabs([
      { id: 'a', title: 'Sheet 2', nextAutoVarIndex: 1, rows: makeRows(['']) },
      { id: 'b', title: 'Sheet 2', nextAutoVarIndex: 1, rows: makeRows(['']) },
      { id: 'c', title: 'Sheet 3', nextAutoVarIndex: 1, rows: makeRows(['# Groceries', '12 + 8']) },
      { id: 'd', title: 'Saved Custom', nextAutoVarIndex: 1, rows: makeRows(['10 * 5']) },
    ]);
    expect(migrated[0].title).not.toBe(migrated[1].title);
    expect(migrated[0].title).toMatch(/^#[2-9bcdfghjkmnpqrstvwxyz]{3}$/);
    expect(migrated[1].title).toMatch(/^#[2-9bcdfghjkmnpqrstvwxyz]{3}$/);
    expect(migrated[2].title).toBe('Groceries');
    expect(migrated[2].isCustomTitle).toBe(false);
    expect(migrated[3].title).toBe('Saved Custom');
    expect(migrated[3].isCustomTitle).toBe(true);

    // Splits any legacy persisted row containing embedded newlines into separate single-line rows
    const splitNewlines = normalizeLoadedTabs([
      {
        id: 'nl',
        title: 'Multi',
        nextAutoVarIndex: 2,
        rows: [{ id: 'r-ml', text: '100 + 200\r\n300 + 400\n500', autoVar: 'ans1' }],
      },
    ]);
    expect(splitNewlines[0].rows).toHaveLength(3);
    expect(splitNewlines[0].rows[0]).toEqual({ id: 'r-ml', text: '100 + 200', autoVar: 'ans1' });
    expect(splitNewlines[0].rows[1].text).toBe('300 + 400');
    expect(splitNewlines[0].rows[2].text).toBe('500');
  });

  it('ignores untouched `# ` starter rows for archiving and exports .md, .csv, and aligned text', () => {
    const untouchedNewTab = createFreshSheetTab();
    expect(untouchedNewTab.rows).toHaveLength(1);
    expect(untouchedNewTab.rows[0].text).toBe('# ');
    expect(isBareHeadingPrompt(untouchedNewTab.rows[0].text)).toBe(true);
    expect(isBareHeadingPrompt('# Trip Budget')).toBe(false);
    expect(isTabWorthArchiving(untouchedNewTab)).toBe(false);
    expect(buildExportFilename('#k4m', 'md')).toBe('sheet-k4m.md');
    expect(buildExportFilename('Trip Budget / Q4', 'md')).toBe('Trip Budget - Q4.md');

    const rows = makeRows(['# Trip Budget', 'Flight: $420', 'Hotel: $280', '---', 'sum + 10%']);
    const evalRows = evaluateSheet(rows, defaultSettings, fixedRates);
    const totalText = computeSheetTotalText(evalRows, defaultSettings, fixedRates);
    expect(totalText).toBe('$1,470');

    const tab: CalculatorTab = {
      id: 't-exp',
      shortCode: '#k4m',
      title: 'Trip Budget',
      isCustomTitle: false,
      nextAutoVarIndex: 1,
      rows,
    };

    const md = formatSheetAsMarkdown(tab, evalRows, totalText);
    expect(md).toContain('# Trip Budget');
    expect(md).toContain('```text');
    expect(md).toContain('Flight: $420');
    expect(md).toContain('= $420');
    expect(md).toContain('\n\n---\n\n');
    expect(md).toContain('**Total: $1,470**');

    const csv = formatSheetAsCsv(tab, evalRows, '$1,470');
    expect(csv.startsWith('\uFEFFLine,Expression,Result,Variable\r\n')).toBe(true);
    expect(csv).toContain('2,Flight: $420,$420,');
    expect(csv).toContain('5,sum + 10%,$770,ans');
    expect(csv).toContain(',Total,"$1,470",');

    const clip = formatSheetForClipboard(tab, evalRows, '$1,470');
    expect(clip).toContain('# Trip Budget');
    expect(clip).toContain('Flight: $420');
    expect(clip).toContain('= $770');
    expect(clip).toContain('Total');
  });

  it('defaults calculator theme to dark, page theme to light, and evaluates starter tutorial sheet', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('dark');
    expect(loadPageTheme()).toBe('light');
    expect(resolveEffectiveScheme('light', true)).toBe('light');
    expect(resolveEffectiveScheme('dark', false)).toBe('dark');
    expect(resolveEffectiveScheme('system', true)).toBe('dark');
    expect(resolveEffectiveScheme('system', false)).toBe('light');

    const [starter] = createStarterTabs();
    expect(starter.title).toBe('Studio Trip');
    const evalRows = evaluateSheet(starter.rows, DEFAULT_SETTINGS, fixedRates);
    expect(evalRows[1].formatted).toBe('255');
    expect(evalRows[2].formatted).toBe('216.75');
    expect(evalRows[5].formatted).toBe('€765');
    expect(evalRows[6].formatted).toBe('€378');
    expect(evalRows[7].formatted).toBe('€1 143');
    expect(evalRows[9].formatted).toBe('0.5');
  });

  it('flips page and calculator themes inversely and resolves /app routes across base paths', () => {
    expect(derivePageThemeFromCalcTheme('dark', false)).toBe('light');
    expect(derivePageThemeFromCalcTheme('light', false)).toBe('dark');
    expect(derivePageThemeFromCalcTheme('system', true)).toBe('light');
    expect(derivePageThemeFromCalcTheme('system', false)).toBe('dark');

    expect(deriveCalcThemeFromPageTheme('light')).toBe('dark');
    expect(deriveCalcThemeFromPageTheme('dark')).toBe('light');

    expect(normalizeBasePrefix('/')).toBe('');
    expect(normalizeBasePrefix('./')).toBe('');
    expect(normalizeBasePrefix('/on-c/')).toBe('/on-c');

    expect(getAppRouteHref('/')).toBe('/app');
    expect(getAppRouteHref('/on-c/')).toBe('/on-c/app');
    expect(getHomeRouteHref('/on-c/')).toBe('/on-c/');

    expect(isAppRouteLocation('/app', '', '/')).toBe(true);
    expect(isAppRouteLocation('/app/', '', '/')).toBe(true);
    expect(isAppRouteLocation('/on-c/app', '', '/on-c/')).toBe(true);
    expect(isAppRouteLocation('/on-c/', '?mode=app', '/on-c/')).toBe(true);
    expect(isAppRouteLocation('/on-c/', '', '/on-c/')).toBe(false);
    expect(isAppRouteLocation('/', '', '/')).toBe(false);
  });

  it('configures live tutorial speed at 0.8x and handles empty app size storage gracefully', () => {
    expect(TOUR_SPEED).toBe(0.8);
    expect(loadSavedAppSize()).toBeNull();
  });

  it('normalizes and validates mock update version query params safely', () => {
    expect(normalizeMockUpdateVersion('1.0.1')).toBe('1.0.1');
    expect(normalizeMockUpdateVersion('v1.2.0')).toBe('1.2.0');
    expect(normalizeMockUpdateVersion(' 2.0.0-rc.1 ')).toBe('2.0.0-rc.1');
    expect(normalizeMockUpdateVersion('')).toBeNull();
    expect(normalizeMockUpdateVersion(null)).toBeNull();
    expect(normalizeMockUpdateVersion('javascript:alert(1)')).toBeNull();
    expect(normalizeMockUpdateVersion('1.0')).toBeNull();
    expect(resolveInitialAppVersion()).toMatch(/^\d+\.\d+\.\d+/);

    expect(UPDATE_CHECK_INTERVAL_MS).toBe(6 * 60 * 60 * 1_000);
    expect(buildReleasePageUrl('1.3.2')).toBe(
      'https://github.com/mj0lken/on-c/releases/tag/v1.3.2'
    );
    expect(buildReleasePageUrl('v1.3.2')).toBe(
      'https://github.com/mj0lken/on-c/releases/tag/v1.3.2'
    );
    expect(buildReleasePageUrl(null)).toBe('https://github.com/mj0lken/on-c/releases/latest');
    expect(buildReleasePageUrl('../evil')).toBe('https://github.com/mj0lken/on-c/releases/latest');

    const now = 1_750_000_000_000;
    expect(formatCheckedAgo(null, now)).toBeNull();
    expect(formatCheckedAgo(now - 20_000, now)).toBe('just now');
    expect(formatCheckedAgo(now - 14 * 60_000, now)).toBe('14m ago');
    expect(formatCheckedAgo(now - 3 * 3_600_000, now)).toBe('3h ago');
    expect(formatCheckedAgo(now - 30 * 3_600_000, now)).toBe('yesterday');
    expect(formatCheckedAgo(now - 72 * 3_600_000, now)).toBe('3d ago');
  });

  it('progressively compacts large and decimal values to fit narrow answer columns', () => {
    const sekSettings: CalculatorSettings = {
      ...defaultSettings,
      defaultCurrency: 'SEK',
      precision: 2,
    };
    const bigSek = { kind: 'currency' as const, amount: 22_481_467_602.93, currency: 'SEK' };
    expect(formatCompactCalcValue(bigSek, sekSettings)).toBe('22.48B SEK');
    expect(formatCompactCalcValue(bigSek, sekSettings, 10)).toBe('22.48B SEK');
    expect(formatCompactCalcValue(bigSek, sekSettings, 9)).toBe('22.5B SEK');
    expect(formatCompactCalcValue(bigSek, sekSettings, 7)).toBe('22B SEK');

    const smallUsd = { kind: 'currency' as const, amount: 19.33, currency: 'USD' };
    expect(formatCompactCalcValue(smallUsd, sekSettings)).toBeNull();
    expect(formatCompactCalcValue(smallUsd, sekSettings, 5)).toBe('$19.3');
    expect(formatCompactCalcValue(smallUsd, sekSettings, 3)).toBe('$19');
    expect(DEFAULT_SETTINGS.showMenuBarIcon).toBe(true);
  });

  it('guards gcd and lcm against non-finite inputs and intermediate overflows while preserving finite results', () => {
    const validRows = makeRows([
      'gcd(12, 18)',
      'gcd(0, 0)',
      'gcd(-12, 18)',
      'gcd(12.9, 18.7)',
      'lcm(0, 5)',
      'lcm(4, 6)',
      'lcm(-4, 6)',
      'lcm(-4, -6)',
      'lcm(4.9, 6.8)',
      'lcm(4, 6, 8)',
      'lcm(1e200, 1e200, 2)',
    ]);
    const validRes = evaluateSheet(validRows, defaultSettings, fixedRates);
    expect(validRes[0].formatted).toBe('6');
    expect(validRes[1].formatted).toBe('0');
    expect(validRes[2].formatted).toBe('6');
    expect(validRes[3].formatted).toBe('6');
    expect(validRes[4].formatted).toBe('0');
    expect(validRes[5].formatted).toBe('12');
    expect(validRes[6].formatted).toBe('12');
    expect(validRes[7].formatted).toBe('12');
    expect(validRes[8].formatted).toBe('12');
    expect(validRes[9].formatted).toBe('24');
    expect(validRes[10].value?.amount).toBe(1e200);

    const nonFiniteRows = makeRows([
      'gcd(1e309, 1)',
      'lcm(1e309, 1)',
      'gcd(171!, 1)',
      'gcd(fact(-1), 1)',
      'gcd(2^1024, 1)',
      'lcm(1e308, 3, 2)',
      '1e305M',
    ]);
    const nonFiniteRes = evaluateSheet(nonFiniteRows, defaultSettings, fixedRates);
    for (const row of nonFiniteRes) {
      expect(row.value).toBeNull();
      expect(row.formatted).toBeNull();
    }
  });

  it('preserves incremental FutureReferenceError semantics for failed earlier definitions, redefinitions, and self-references', () => {
    // 1. Failed earlier definition + valid later definition -> FutureReferenceError in between
    const failedEarlier = evaluateSheet(
      makeRows(['x = 1 / 0', 'x + 5', 'x = 10', 'x + 5']),
      defaultSettings,
      fixedRates
    );
    expect(failedEarlier[0].value).toBeNull();
    expect(failedEarlier[1].refError).toContain('x');
    expect(failedEarlier[2].formatted).toBe('10');
    expect(failedEarlier[3].formatted).toBe('15');

    // 2. Valid earlier definition + redefinition -> uses active earlier value cleanly
    const redefined = evaluateSheet(
      makeRows(['x = 10', 'x + 5', 'x = x + 20', 'x + 1']),
      defaultSettings,
      fixedRates
    );
    expect(redefined[0].formatted).toBe('10');
    expect(redefined[1].formatted).toBe('15');
    expect(redefined[2].formatted).toBe('30');
    expect(redefined[3].formatted).toBe('31');

    // 3. Self-reference on only defining row -> FutureReferenceError on row 0, no bogus error on row 1
    const selfRef = evaluateSheet(makeRows(['y = y + 1', 'y + 5']), defaultSettings, fixedRates);
    expect(selfRef[0].refError).toContain('y');
    expect(selfRef[1].refError).toBeUndefined();
    expect(selfRef[1].value).toBeNull();

    // 4. Stale autoVar on empty/heading row expires after that row
    const staleAuto = evaluateSheet(
      makeRows([{ text: '', autoVar: 'ans9' }, 'ans9 + 1']),
      defaultSettings,
      fixedRates
    );
    expect(staleAuto[1].refError).toBeUndefined();
  });

  it('normalizes phrase operators in one pass and keeps sticky-regex lexing & highlighting lossless', () => {
    const phraseRows = evaluateSheet(
      makeRows([
        '25 as a % of 200',
        '25 as % of 200',
        '25 is what % of 200',
        '6 multiplied   by 7',
        '84 divided by 2',
        '10 square metres in sq ft',
        '100 km/h in miles per hour',
        '10 meters per second in km/h',
      ]),
      defaultSettings,
      fixedRates
    );
    expect(phraseRows[0].formatted).toBe('12.5%');
    expect(phraseRows[1].formatted).toBe('12.5%');
    expect(phraseRows[2].formatted).toBe('12.5%');
    expect(phraseRows[3].formatted).toBe('42');
    expect(phraseRows[4].formatted).toBe('42');
    expect(phraseRows[5].formatted).toBe('107.6391 ft²');
    expect(phraseRows[6].formatted).toBe('62.1371 mph');
    expect(phraseRows[7].formatted).toBe('36 km/h');

    const complexLines = [
      'CA$120 + 50 zł + 100 Kč // multi-char currency symbols',
      '32 °F to °C + sin(30°)',
      '4 << 2 + 16 >> 1 + 2 ** 3',
      '10 square centimetres + 5 fl oz',
      'x = 42 // assignment',
    ];
    for (const line of complexLines) {
      const spans = highlightLine(line, new Set(['x']), 'USD');
      expect(spans.map((s) => s.text).join('')).toBe(line);
    }

    // Highlight cache reflects variable set changes without sorting
    const beforeVar = highlightLine('rate * 2', new Set(), 'USD');
    const afterVar = highlightLine('rate * 2', new Set(['rate']), 'USD');
    expect(beforeVar[0].type).toBe('text');
    expect(afterVar[0].type).toBe('variable');
  });

  it('computes DST-safe calendar-day archive retention and falls back to UTC for invalid time zones', () => {
    const sampleTab: CalculatorTab = {
      id: 't-dst',
      title: 'DST Sheet',
      nextAutoVarIndex: 1,
      rows: [{ id: 'r1', text: '100 + 200' }],
    };

    // America/New_York spring-forward on 2026-03-08 (23h day):
    // Archived 2026-03-01 12:00 EST (17:00Z) + 30 calendar days -> 2026-03-31 12:00 EDT (16:00Z)
    const springArchived = {
      archiveId: 'arc-spring',
      tab: sampleTab,
      archivedAtEpochMs: Date.parse('2026-03-01T17:00:00Z'),
      archivedTimeZone: 'America/New_York',
    };
    const atStart = getArchiveStatusInfo(springArchived, 30, Date.parse('2026-03-01T17:00:00Z'));
    expect(atStart.isExpired).toBe(false);
    expect(atStart.isoRemaining).toBe('P30D');
    expect(atStart.remainingText).toContain('30');

    const oneMinBeforeSpringExpiry = getArchiveStatusInfo(
      springArchived,
      30,
      Date.parse('2026-03-31T15:59:00Z')
    );
    expect(oneMinBeforeSpringExpiry.isExpired).toBe(false);
    const atSpringExpiry = getArchiveStatusInfo(
      springArchived,
      30,
      Date.parse('2026-03-31T16:00:00Z')
    );
    expect(atSpringExpiry.isExpired).toBe(true);

    // America/New_York fall-back on 2026-11-01 (25h day):
    // Archived 2026-10-15 12:00 EDT (16:00Z) + 30 calendar days -> 2026-11-14 12:00 EST (17:00Z)
    const fallArchived = {
      archiveId: 'arc-fall',
      tab: sampleTab,
      archivedAtEpochMs: Date.parse('2026-10-15T16:00:00Z'),
      archivedTimeZone: 'America/New_York',
    };
    expect(
      getArchiveStatusInfo(fallArchived, 30, Date.parse('2026-11-14T16:59:00Z')).isExpired
    ).toBe(false);
    expect(
      getArchiveStatusInfo(fallArchived, 30, Date.parse('2026-11-14T17:00:00Z')).isExpired
    ).toBe(true);

    // Invalid timezone falls back gracefully to UTC without throwing
    const invalidTzArchived = {
      archiveId: 'arc-bad-tz',
      tab: sampleTab,
      archivedAtEpochMs: Date.parse('2026-05-01T12:00:00Z'),
      archivedTimeZone: 'Invalid/Nonexistent_Zone',
    };
    const invalidTzInfo = getArchiveStatusInfo(
      invalidTzArchived,
      7,
      Date.parse('2026-05-01T12:00:00Z')
    );
    expect(invalidTzInfo.isExpired).toBe(false);
    expect(invalidTzInfo.isoRemaining).toBe('P7D');

    // WeakMap memoization invalidates if archivedAtEpochMs or archivedTimeZone changes
    const mutableEntry = {
      archiveId: 'arc-memo',
      tab: sampleTab,
      archivedAtEpochMs: Date.parse('2026-05-01T12:00:00Z'),
      archivedTimeZone: 'UTC',
    };
    const exp7 = getArchiveExpiresEpochMs(mutableEntry, 7);
    expect(exp7).toBe(Date.parse('2026-05-08T12:00:00Z'));
    expect(isArchiveEntryExpired(mutableEntry, 7, exp7 - 1)).toBe(false);
    expect(isArchiveEntryExpired(mutableEntry, 7, exp7)).toBe(true);

    mutableEntry.archivedAtEpochMs = Date.parse('2026-05-02T12:00:00Z');
    expect(getArchiveExpiresEpochMs(mutableEntry, 7)).toBe(Date.parse('2026-05-09T12:00:00Z'));

    mutableEntry.archivedTimeZone = 'America/New_York';
    expect(getArchiveExpiresEpochMs(mutableEntry, 7)).toBe(Date.parse('2026-05-09T12:00:00Z'));
  });
});

describe('SheetEvalSession incremental evaluation & highlightLine cache', () => {
  const rates = getInitialRates(false).rates;

  function makeSeededRng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 0x100000000;
    };
  }

  it('matches fresh evaluateSheet identically across 250 randomized edits, insertions, deletions, and setting changes', () => {
    const rng = makeSeededRng(0xc0ffee42);
    const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
    const snippets = [
      '',
      '---',
      '# Section',
      '// comment note',
      '/units',
      '10 + 25',
      'ans * 2',
      'sum',
      'avg',
      'x = 12',
      'y = x + 5',
      'm = 100',
      'm + 5',
      'x + y',
      'z + 1',
      'z = 99',
      'ans1 + 10',
      'ans2 * 3',
      'Flight: $420 in EUR',
      'Hotel: 2 000 SEK in EUR',
      'sin 30°',
      '100 + 20% discount',
    ];

    let nextId = 1;
    let rows: SheetRow[] = Array.from({ length: 45 }, (_, idx) => ({
      id: `fuzz-${nextId++}`,
      text: snippets[idx % snippets.length],
      autoVar: idx === 5 ? 'ans1' : idx === 20 ? 'ans2' : undefined,
    }));

    let settings: CalculatorSettings = { ...DEFAULT_SETTINGS };
    let currentRates = rates;
    let now = new Date('2026-06-15T12:00:00Z');
    const session = new SheetEvalSession();

    expect(session.evaluate(rows, settings, currentRates, now)).toEqual(
      evaluateSheet(rows, settings, currentRates, now)
    );

    for (let step = 0; step < 250; step++) {
      const action = rng();
      if (action < 0.45 && rows.length > 0) {
        // Edit a single row (preserves object identity of all other rows)
        const idx = Math.floor(rng() * rows.length);
        const nextRows = rows.slice();
        const prev = nextRows[idx];
        nextRows[idx] = {
          ...prev,
          text: pick(snippets),
          autoVar: rng() < 0.08 ? pick(['ans1', 'ans2', undefined]) : prev.autoVar,
        };
        rows = nextRows;
      } else if (action < 0.65 && rows.length < 90) {
        // Insert a row at random position
        const idx = Math.floor(rng() * (rows.length + 1));
        const nextRows = rows.slice();
        nextRows.splice(idx, 0, {
          id: `fuzz-${nextId++}`,
          text: pick(snippets),
        });
        rows = nextRows;
      } else if (action < 0.8 && rows.length > 1) {
        // Delete a row (including tail deletions)
        const idx = rng() < 0.3 ? rows.length - 1 : Math.floor(rng() * rows.length);
        const nextRows = rows.slice();
        nextRows.splice(idx, 1);
        rows = nextRows;
      } else if (action < 0.9) {
        // Toggle evaluation-relevant or UI-only setting
        settings = {
          ...settings,
          defaultCurrency: pick(['USD', 'EUR', 'SEK']),
          precision: pick([2, 4]),
          angleUnit: pick(['deg', 'rad']),
          thousandsSeparator: pick(['space', 'comma', 'none']),
          theme: pick(['dark', 'light']),
        };
      } else if (action < 0.95) {
        // New rates reference
        currentRates = { ...rates, EUR: 0.9 + (step % 5) * 0.01 };
      } else {
        // Advance `now`
        now = new Date(now.getTime() + 86_400_000);
      }

      const incremental = session.evaluate(rows, settings, currentRates, now);
      const fresh = evaluateSheet(rows, settings, currentRates, now);
      expect(incremental).toEqual(fresh);
    }
  });

  it('clones prefix rows instead of mutating cached EvaluatedRow objects in place', () => {
    const session = new SheetEvalSession();
    const row0: SheetRow = { id: 'r0', text: '100', autoVar: 'ans1' };
    const row1: SheetRow = { id: 'r1', text: '' };
    const first = session.evaluate([row0, row1], DEFAULT_SETTINGS, rates);
    expect(first[0].isLatestAns).toBe(true);
    expect(first[0].isAutoVarReferenced).toBe(false);

    // Edit row 1 to reference ans1; row 0's previous snapshot must NOT be mutated in place
    const second = session.evaluate(
      [row0, { id: 'r1', text: 'ans1 + 50' }],
      DEFAULT_SETTINGS,
      rates
    );
    expect(first[0].isLatestAns).toBe(true);
    expect(first[0].isAutoVarReferenced).toBe(false);
    expect(second[0].isLatestAns).toBe(false);
    expect(second[0].isAutoVarReferenced).toBe(true);
    expect(second[1].isLatestAns).toBe(true);
  });

  it('invalidates highlightLine cache accurately when known variables change and handles LRU variants', () => {
    const withoutVar = highlightLine('m + 5', new Set(), 'USD');
    expect(withoutVar[0]).toMatchObject({ type: 'unit', text: 'm' });

    const withVar = highlightLine('m + 5', new Set(['m']), 'USD');
    expect(withVar[0]).toMatchObject({ type: 'variable', text: 'm' });

    // Switching back hits the non-variable variant cleanly
    const backWithoutVar = highlightLine('m + 5', new Set(), 'USD');
    expect(backWithoutVar[0]).toMatchObject({ type: 'unit', text: 'm' });

    // Mixed-case variable in knownVariables is respected
    const withMixed = highlightLine('MyVar + 1', new Set(['MyVar']), 'USD');
    expect(withMixed[0]).toMatchObject({ type: 'variable', text: 'MyVar' });
  });
});
