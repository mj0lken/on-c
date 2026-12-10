import { describe, expect, it } from 'vitest';
import { autoSpaceExpression } from './autoSpace';
import {
  convertCurrency,
  CURRENCIES,
  getInitialRates,
  registerCurrencies,
  SYMBOL_TO_CURRENCY,
} from './currencies';
import { evaluateSheet } from './evaluator';
import { DEFAULT_SETTINGS } from './storage';
import { highlightLine, isUnitsCommand } from './tokenizer';
import {
  convertUnitValue,
  resolveUnit,
  UNIT_CATEGORIES,
  UNIT_LIST_PUBLIC,
  UNITS_BY_ID,
  unitDisplayName,
} from './units';

const evalOne = (text: string, defaultCurrency = 'USD', rates = getInitialRates().rates) => {
  const [row] = evaluateSheet(
    [{ id: 'r0', text }],
    { ...DEFAULT_SETTINGS, defaultCurrency, precision: 6 },
    rates
  );
  return row;
};

describe('/units reference', () => {
  it('every category example converts to a value', () => {
    const rows = UNIT_CATEGORIES.map((c, i) => ({ id: `r${i}`, text: c.example }));
    const res = evaluateSheet(rows, DEFAULT_SETTINGS, getInitialRates().rates);
    res.forEach((r, i) => {
      expect(r.value, UNIT_CATEGORIES[i].example).toBeTruthy();
      expect(r.formatted, UNIT_CATEGORIES[i].example).toBeTruthy();
    });
  });

  it('every unit belongs to a listed category', () => {
    const ids = new Set(UNIT_CATEGORIES.map((c) => c.id));
    for (const u of UNIT_LIST_PUBLIC) expect(ids.has(u.category)).toBe(true);
  });

  it('tags unit spans with their category for coloring', () => {
    const spans = highlightLine('2 ft in m', new Set());
    const units = spans.filter((s) => s.type === 'unit');
    expect(units.map((s) => s.category)).toEqual(['length', 'length']);
  });

  it('shows readable singular unit names and clean aliases with no typos', () => {
    const names = [
      's',
      'min',
      'h',
      'day',
      'kg',
      'in',
      'ft',
      'C',
      'floz',
      'cm2',
      'm2',
      'ft2',
      'in2',
      'mps',
      'kph',
      'mph',
    ].map((id) => unitDisplayName(UNITS_BY_ID[id]));
    expect(names).toEqual([
      'Second',
      'Minute',
      'Hour',
      'Day',
      'Kilogram',
      'Inch',
      'Foot',
      'Celsius',
      'Fluid ounce',
      'Square centimeter',
      'Square meter',
      'Square foot',
      'Square inch',
      'Meters per second',
      'Kilometers per hour',
      'Miles per hour',
    ]);
    for (const u of UNIT_LIST_PUBLIC) {
      for (const alias of u.aliases) {
        expect(alias, `dirty alias on ${u.id}`).not.toContain('_');
      }
    }
  });
});

describe('exhaustive unit & conversion coverage', () => {
  it('converts EVERY pair of units within EVERY category using displayed symbols', () => {
    const failures: string[] = [];

    for (const cat of UNIT_CATEGORIES) {
      const members = UNIT_LIST_PUBLIC.filter((u) => u.category === cat.id);
      for (const from of members) {
        for (const to of members) {
          const expr = `10 ${from.symbol} in ${to.symbol}`;
          const res = evalOne(expr);
          const expected = convertUnitValue(10, from.id, to.id);
          if (expected === null) {
            failures.push(`${expr}: convertUnitValue returned null`);
            continue;
          }
          if (!res.value || res.value.kind !== 'unit' || res.value.unit !== to.id) {
            failures.push(
              `${expr}: expected unit=${to.id} (${expected}), got ${JSON.stringify(res.value)} (formatted=${res.formatted})`
            );
            continue;
          }
          const tol = Math.max(1e-6, Math.abs(expected) * 1e-6);
          if (Math.abs(res.value.amount - expected) > tol) {
            failures.push(`${expr}: expected ${expected}, got ${res.value.amount}`);
          }
        }
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('resolves EVERY alias of EVERY unit both as source and as target', () => {
    const failures: string[] = [];

    for (const cat of UNIT_CATEGORIES) {
      const members = UNIT_LIST_PUBLIC.filter((u) => u.category === cat.id);
      const anchor = members[0];
      const altAnchor = members[members.length - 1];

      for (const u of members) {
        const peer = u.id === anchor.id ? altAnchor : anchor;
        const forms = new Set([u.id, u.symbol, ...u.aliases]);

        for (const form of forms) {
          // Source form -> peer symbol
          const srcExpr = `10 ${form} in ${peer.symbol}`;
          const srcRes = evalOne(srcExpr);
          const srcExp = convertUnitValue(10, u.id, peer.id)!;
          if (!srcRes.value || srcRes.value.kind !== 'unit' || srcRes.value.unit !== peer.id) {
            failures.push(
              `SRC "${srcExpr}": expected ${peer.id}, got ${JSON.stringify(srcRes.value)}`
            );
          } else {
            const tol = Math.max(1e-6, Math.abs(srcExp) * 1e-6);
            if (Math.abs(srcRes.value.amount - srcExp) > tol) {
              failures.push(`SRC "${srcExpr}": expected ${srcExp}, got ${srcRes.value.amount}`);
            }
          }

          // Peer symbol -> target form
          const dstExpr = `10 ${peer.symbol} in ${form}`;
          const dstRes = evalOne(dstExpr);
          const dstExp = convertUnitValue(10, peer.id, u.id)!;
          if (!dstRes.value || dstRes.value.kind !== 'unit' || dstRes.value.unit !== u.id) {
            failures.push(
              `DST "${dstExpr}": expected ${u.id}, got ${JSON.stringify(dstRes.value)}`
            );
          } else {
            const tol = Math.max(1e-6, Math.abs(dstExp) * 1e-6);
            if (Math.abs(dstRes.value.amount - dstExp) > tol) {
              failures.push(`DST "${dstExpr}": expected ${dstExp}, got ${dstRes.value.amount}`);
            }
          }
        }
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('handles attached (no-space), negative, compound, and arithmetic unit conversions', () => {
    const cases: Array<[string, string, number]> = [
      ['100km/h in mph', 'mph', 100 / 3.6 / 0.44704],
      ['10m/s in km/h', 'kph', 36],
      ['10 meters per second in km/h', 'kph', 36],
      ['100 kilometers per hour in miles per hour', 'mph', 100 / 3.6 / 0.44704],
      ['100cm² in m²', 'm2', 0.01],
      ['100ft² in m²', 'm2', 100 * 0.09290304],
      ['10in² in cm²', 'cm2', (10 * 0.00064516) / 0.0001],
      ['100 m² in ft²', 'ft2', 100 / 0.09290304],
      ['100 cm² in in²', 'in2', (100 * 0.0001) / 0.00064516],
      ['-40 °C in °F', 'F', -40],
      ['-40 °F in °C', 'C', -40],
      ['0 °C in K', 'K', 273.15],
      ['273.15 K in °C', 'C', 0],
      ['300K in °C', 'C', 26.85],
      ['212°F in °C', 'C', 100],
      ['100°C in °F', 'F', 212],
      ['180° in rad', 'rad', Math.PI],
      ['pi rad in deg', 'deg', 180],
      ['5\' 10" in cm', 'cm', 70 * 2.54],
      ['5 ft 10 in cm', 'cm', 70 * 2.54],
      ['5 ft 10 in in cm', 'cm', 70 * 2.54],
      ['5 ft 10 in to cm', 'cm', 70 * 2.54],
      ['2 h 30 min in min', 'min', 150],
      ['5 lb 8 oz in kg', 'kg', 5.5 * 0.45359237],
      ['1 m + 50 cm', 'm', 1.5],
      ['10 m * 5 m', 'm2', 50],
      ['10 ft * 12 ft', 'ft2', 120],
      ['100 km / 2 h', 'kph', 50],
      ['60 mi / 1 h', 'mph', 60],
      ['100 m / 10 s', 'mps', 10],
      ['8 bits in B', 'B', 1],
      ['1 B in b', 'bit', 8],
      ['1 GiB in MiB', 'MiB', 1024],
      ['1 GB in MB', 'MB', 1000],
      ['24 px in rem', 'rem', 1.5],
      ['12 pt in px', 'px', 16],
      ['2 pint in ml', 'ml', 2 * 473.176473],
      ['1 L in pint', 'pint', 1 / 0.473176473],
      ['8 fl oz in ml', 'ml', 8 * 29.5735295625],
      ['100 sq cm in m2', 'm2', 0.01],
    ];

    const failures: string[] = [];
    for (const [expr, expectedUnit, expectedAmt] of cases) {
      const res = evalOne(expr);
      if (!res.value || res.value.kind !== 'unit' || res.value.unit !== expectedUnit) {
        failures.push(
          `${expr}: expected ${expectedUnit} (${expectedAmt}), got ${JSON.stringify(res.value)}`
        );
        continue;
      }
      const tol = Math.max(1e-5, Math.abs(expectedAmt) * 1e-5);
      if (Math.abs(res.value.amount - expectedAmt) > tol) {
        failures.push(`${expr}: expected ${expectedAmt}, got ${res.value.amount}`);
      }
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('rejects incompatible cross-category and unit<->currency conversions', () => {
    const invalid = [
      '10 km in kg',
      '5 L in s',
      '100 °C in m',
      '24 px in kg',
      '10 km in USD',
      '$100 in km',
      '$100 km',
      '20 °C + 5 °F',
    ];
    for (const expr of invalid) {
      const res = evalOne(expr);
      expect(res.value, `${expr} should not convert`).toBeNull();
    }
  });

  it('guards unit lookups against Object.prototype property names', () => {
    for (const key of ['constructor', 'toString', 'valueOf', '__proto__', 'hasOwnProperty']) {
      expect(resolveUnit(key)).toBeNull();
      expect(convertUnitValue(10, key, 'm')).toBeNull();
      expect(convertUnitValue(10, 'm', key)).toBeNull();
    }
  });

  it('protects unit conversions against colliding dynamic FX currency codes (CUP, KGS)', () => {
    registerCurrencies(['CUP', 'KGS', 'ALL', 'TOP', 'GEL']);
    const rates = { ...getInitialRates().rates, CUP: 24, KGS: 86 };

    const cupSrc = evalOne('2 CUP in ml', 'USD', rates);
    expect(cupSrc.value).toMatchObject({ kind: 'unit', unit: 'ml' });
    expect(cupSrc.value!.amount).toBeCloseTo(2 * 236.5882365, 4);

    const cupDst = evalOne('1000 ml in CUP', 'USD', rates);
    expect(cupDst.value).toMatchObject({ kind: 'unit', unit: 'cup' });
    expect(cupDst.value!.amount).toBeCloseTo(1000 / 236.5882365, 4);

    const kgsSrc = evalOne('5 KGS in lb', 'USD', rates);
    expect(kgsSrc.value).toMatchObject({ kind: 'unit', unit: 'lb' });
    expect(kgsSrc.value!.amount).toBeCloseTo(5000 / 453.59237, 4);

    const kgsDst = evalOne('10 lb in KGS', 'USD', rates);
    expect(kgsDst.value).toMatchObject({ kind: 'unit', unit: 'kg' });
    expect(kgsDst.value!.amount).toBeCloseTo((10 * 453.59237) / 1000, 4);

    // Explicit currency conversions with CUP / KGS still work
    const cupFx = evalOne('100 USD in CUP', 'USD', rates);
    expect(cupFx.value).toMatchObject({ kind: 'currency', currency: 'CUP' });
    expect(cupFx.value!.amount).toBeCloseTo(2400, 4);

    const cupBack = evalOne('2400 CUP in USD', 'USD', rates);
    expect(cupBack.value).toMatchObject({ kind: 'currency', currency: 'USD' });
    expect(cupBack.value!.amount).toBeCloseTo(100, 4);
  });

  it('converts EVERY curated currency code, symbol, and word alias accurately', () => {
    const rates = getInitialRates().rates;
    const failures: string[] = [];

    for (const info of Object.values(CURRENCIES)) {
      if (!rates[info.code]) continue;
      const toUsd = evalOne(`100 ${info.code} in USD`, 'EUR', rates);
      const expUsd = convertCurrency(100, info.code, 'USD', rates);
      if (!toUsd.value || toUsd.value.kind !== 'currency' || toUsd.value.currency !== 'USD') {
        failures.push(`100 ${info.code} in USD: got ${JSON.stringify(toUsd.value)}`);
      } else if (Math.abs(toUsd.value.amount - expUsd) > Math.max(1e-6, Math.abs(expUsd) * 1e-6)) {
        failures.push(`100 ${info.code} in USD: expected ${expUsd}, got ${toUsd.value.amount}`);
      }

      const fromUsd = evalOne(`100 USD in ${info.code}`, 'EUR', rates);
      const expTarget = convertCurrency(100, 'USD', info.code, rates);
      if (
        !fromUsd.value ||
        fromUsd.value.kind !== 'currency' ||
        fromUsd.value.currency !== info.code
      ) {
        failures.push(`100 USD in ${info.code}: got ${JSON.stringify(fromUsd.value)}`);
      } else if (
        Math.abs(fromUsd.value.amount - expTarget) > Math.max(1e-6, Math.abs(expTarget) * 1e-6)
      ) {
        failures.push(
          `100 USD in ${info.code}: expected ${expTarget}, got ${fromUsd.value.amount}`
        );
      }
    }

    for (const [sym, code] of Object.entries(SYMBOL_TO_CURRENCY)) {
      const expr = `${sym}100 in EUR`;
      const res = evalOne(expr, 'USD', rates);
      const exp = convertCurrency(100, code, 'EUR', rates);
      if (!res.value || res.value.kind !== 'currency' || res.value.currency !== 'EUR') {
        failures.push(`${expr}: got ${JSON.stringify(res.value)}`);
      } else if (Math.abs(res.value.amount - exp) > Math.max(1e-6, Math.abs(exp) * 1e-6)) {
        failures.push(`${expr}: expected ${exp}, got ${res.value.amount}`);
      }
    }

    const wordAliases: Array<[string, string]> = [
      ['dollars', 'USD'],
      ['bucks', 'USD'],
      ['euros', 'EUR'],
      ['sterling', 'GBP'],
      ['quid', 'GBP'],
      ['kronor', 'SEK'],
      ['kr', 'SEK'],
      ['francs', 'CHF'],
      ['yen', 'JPY'],
      ['yuan', 'CNY'],
      ['rmb', 'CNY'],
      ['rupees', 'INR'],
      ['won', 'KRW'],
      ['reais', 'BRL'],
      ['pesos', 'MXN'],
      ['zloty', 'PLN'],
      ['lira', 'TRY'],
      ['shekels', 'ILS'],
      ['dirhams', 'AED'],
      ['baht', 'THB'],
      ['bitcoin', 'BTC'],
      ['ethereum', 'ETH'],
      ['solana', 'SOL'],
    ];
    for (const [alias, code] of wordAliases) {
      const expr = `10 ${alias} in USD`;
      const res = evalOne(expr, 'SEK', rates);
      const exp = convertCurrency(10, code, 'USD', rates);
      if (!res.value || res.value.kind !== 'currency' || res.value.currency !== 'USD') {
        failures.push(`${expr}: got ${JSON.stringify(res.value)}`);
      } else if (Math.abs(res.value.amount - exp) > Math.max(1e-6, Math.abs(exp) * 1e-6)) {
        failures.push(`${expr}: expected ${exp}, got ${res.value.amount}`);
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('auto-spaces attached numeric unit and currency inputs cleanly', () => {
    const cases: Array<[string, string]> = [
      ['25EUR', '25 EUR'],
      ['100km/h', '100 km/h'],
      ['10m/s', '10 m/s'],
      ['100cm²', '100 cm²'],
      ['100ft²', '100 ft²'],
      ['10in²', '10 in²'],
      ['1.5GB', '1.5 GB'],
      ['24px', '24 px'],
      ['12pt', '12 pt'],
      ['2pint', '2 pint'],
    ];
    for (const [input, expected] of cases) {
      const out = autoSpaceExpression(input.slice(0, -1), input, input.length, 'USD');
      expect(out.text, input).toBe(expected);
    }
  });

  it('converts all number bases accurately', () => {
    const cases: Array<[string, string]> = [
      ['255 in hex', '0xFF'],
      ['255 in hexadecimal', '0xFF'],
      ['255 in bin', '0b11111111'],
      ['255 in binary', '0b11111111'],
      ['255 in oct', '0o377'],
      ['255 in octal', '0o377'],
      ['0xFF in dec', '255'],
      ['0xFF in bin', '0b11111111'],
      ['0xFF in oct', '0o377'],
      ['0b1010 in hex', '0xA'],
      ['0b1010 in dec', '10'],
      ['0o17 in dec', '15'],
      ['0o17 in hex', '0xF'],
      ['-15 in hex', '-0xF'],
      ['0xFF + 1 in hex', '0x100'],
    ];
    for (const [expr, expected] of cases) {
      expect(evalOne(expr).formatted, expr).toBe(expected);
    }
  });

  it('highlights area superscripts, multi-word units, speed units, and /units command cleanly', () => {
    for (const line of [
      '100 ft² in m²',
      '10 in² in cm²',
      '100 km/h in mph',
      '10 m/s in km/h',
      '8 fl oz in mL',
      '100 sq cm in m²',
    ]) {
      const spans = highlightLine(line, new Set());
      expect(spans.map((s) => s.text).join('')).toBe(line);
      expect(spans.filter((s) => s.type === 'unit').length, line).toBe(2);
    }
    const flozCats = highlightLine('8 fl oz in mL', new Set())
      .filter((s) => s.type === 'unit')
      .map((s) => s.category);
    expect(flozCats).toEqual(['volume', 'volume']);
    const sqcmCats = highlightLine('100 sq cm in m²', new Set())
      .filter((s) => s.type === 'unit')
      .map((s) => s.category);
    expect(sqcmCats).toEqual(['area', 'area']);
    expect(isUnitsCommand('/units')).toBe(true);
    expect(highlightLine('/units', new Set())).toEqual([{ type: 'command', text: '/units' }]);
    const unitCmdRow = evalOne('/units');
    expect(unitCmdRow.kind).toBe('command');
    expect(unitCmdRow.formatted).toBe('Open Units ↵');
  });
});
