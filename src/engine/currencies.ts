export interface CurrencyInfo {
  code: string;
  symbol: string;
  symbolPosition: 'prefix' | 'suffix' | 'code';
  name: string;
  decimals: number;
  /** Default fallback units per 1 USD */
  fallbackPerUsd: number;
}

function createSafeRecord<T>(entries: Record<string, T>): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, entries);
}

export const CURRENCIES: Record<string, CurrencyInfo> = createSafeRecord<CurrencyInfo>({
  USD: {
    code: 'USD',
    symbol: '$',
    symbolPosition: 'prefix',
    name: 'US Dollar',
    decimals: 2,
    fallbackPerUsd: 1,
  },
  EUR: {
    code: 'EUR',
    symbol: '€',
    symbolPosition: 'prefix',
    name: 'Euro',
    decimals: 2,
    fallbackPerUsd: 0.92,
  },
  GBP: {
    code: 'GBP',
    symbol: '£',
    symbolPosition: 'prefix',
    name: 'British Pound',
    decimals: 2,
    fallbackPerUsd: 0.79,
  },
  SEK: {
    code: 'SEK',
    symbol: 'kr',
    symbolPosition: 'code',
    name: 'Swedish Krona',
    decimals: 2,
    fallbackPerUsd: 10.65,
  },
  NOK: {
    code: 'NOK',
    symbol: 'kr',
    symbolPosition: 'code',
    name: 'Norwegian Krone',
    decimals: 2,
    fallbackPerUsd: 10.95,
  },
  DKK: {
    code: 'DKK',
    symbol: 'kr',
    symbolPosition: 'code',
    name: 'Danish Krone',
    decimals: 2,
    fallbackPerUsd: 6.86,
  },
  CHF: {
    code: 'CHF',
    symbol: 'CHF',
    symbolPosition: 'code',
    name: 'Swiss Franc',
    decimals: 2,
    fallbackPerUsd: 0.88,
  },
  JPY: {
    code: 'JPY',
    symbol: '¥',
    symbolPosition: 'prefix',
    name: 'Japanese Yen',
    decimals: 0,
    fallbackPerUsd: 152.4,
  },
  CAD: {
    code: 'CAD',
    symbol: 'CA$',
    symbolPosition: 'prefix',
    name: 'Canadian Dollar',
    decimals: 2,
    fallbackPerUsd: 1.39,
  },
  AUD: {
    code: 'AUD',
    symbol: 'A$',
    symbolPosition: 'prefix',
    name: 'Australian Dollar',
    decimals: 2,
    fallbackPerUsd: 1.53,
  },
  NZD: {
    code: 'NZD',
    symbol: 'NZ$',
    symbolPosition: 'prefix',
    name: 'New Zealand Dollar',
    decimals: 2,
    fallbackPerUsd: 1.68,
  },
  CNY: {
    code: 'CNY',
    symbol: 'CN¥',
    symbolPosition: 'prefix',
    name: 'Chinese Yuan',
    decimals: 2,
    fallbackPerUsd: 7.23,
  },
  HKD: {
    code: 'HKD',
    symbol: 'HK$',
    symbolPosition: 'prefix',
    name: 'Hong Kong Dollar',
    decimals: 2,
    fallbackPerUsd: 7.78,
  },
  SGD: {
    code: 'SGD',
    symbol: 'S$',
    symbolPosition: 'prefix',
    name: 'Singapore Dollar',
    decimals: 2,
    fallbackPerUsd: 1.34,
  },
  INR: {
    code: 'INR',
    symbol: '₹',
    symbolPosition: 'prefix',
    name: 'Indian Rupee',
    decimals: 2,
    fallbackPerUsd: 84.4,
  },
  KRW: {
    code: 'KRW',
    symbol: '₩',
    symbolPosition: 'prefix',
    name: 'South Korean Won',
    decimals: 0,
    fallbackPerUsd: 1395,
  },
  BRL: {
    code: 'BRL',
    symbol: 'R$',
    symbolPosition: 'prefix',
    name: 'Brazilian Real',
    decimals: 2,
    fallbackPerUsd: 5.75,
  },
  MXN: {
    code: 'MXN',
    symbol: 'MX$',
    symbolPosition: 'prefix',
    name: 'Mexican Peso',
    decimals: 2,
    fallbackPerUsd: 20.1,
  },
  ZAR: {
    code: 'ZAR',
    symbol: 'R',
    symbolPosition: 'code',
    name: 'South African Rand',
    decimals: 2,
    fallbackPerUsd: 18.1,
  },
  PLN: {
    code: 'PLN',
    symbol: 'zł',
    symbolPosition: 'suffix',
    name: 'Polish Zloty',
    decimals: 2,
    fallbackPerUsd: 4.02,
  },
  CZK: {
    code: 'CZK',
    symbol: 'Kč',
    symbolPosition: 'suffix',
    name: 'Czech Koruna',
    decimals: 2,
    fallbackPerUsd: 23.3,
  },
  HUF: {
    code: 'HUF',
    symbol: 'Ft',
    symbolPosition: 'code',
    name: 'Hungarian Forint',
    decimals: 0,
    fallbackPerUsd: 376,
  },
  TRY: {
    code: 'TRY',
    symbol: '₺',
    symbolPosition: 'prefix',
    name: 'Turkish Lira',
    decimals: 2,
    fallbackPerUsd: 34.4,
  },
  ILS: {
    code: 'ILS',
    symbol: '₪',
    symbolPosition: 'prefix',
    name: 'Israeli Shekel',
    decimals: 2,
    fallbackPerUsd: 3.74,
  },
  AED: {
    code: 'AED',
    symbol: 'AED',
    symbolPosition: 'code',
    name: 'UAE Dirham',
    decimals: 2,
    fallbackPerUsd: 3.6725,
  },
  SAR: {
    code: 'SAR',
    symbol: 'SAR',
    symbolPosition: 'code',
    name: 'Saudi Riyal',
    decimals: 2,
    fallbackPerUsd: 3.75,
  },
  THB: {
    code: 'THB',
    symbol: '฿',
    symbolPosition: 'prefix',
    name: 'Thai Baht',
    decimals: 2,
    fallbackPerUsd: 34.6,
  },
  TWD: {
    code: 'TWD',
    symbol: 'NT$',
    symbolPosition: 'prefix',
    name: 'Taiwan Dollar',
    decimals: 2,
    fallbackPerUsd: 32.4,
  },
  PHP: {
    code: 'PHP',
    symbol: '₱',
    symbolPosition: 'prefix',
    name: 'Philippine Peso',
    decimals: 2,
    fallbackPerUsd: 58.6,
  },
  IDR: {
    code: 'IDR',
    symbol: 'Rp',
    symbolPosition: 'prefix',
    name: 'Indonesian Rupiah',
    decimals: 0,
    fallbackPerUsd: 15800,
  },
  MYR: {
    code: 'MYR',
    symbol: 'RM',
    symbolPosition: 'prefix',
    name: 'Malaysian Ringgit',
    decimals: 2,
    fallbackPerUsd: 4.45,
  },
  ISK: {
    code: 'ISK',
    symbol: 'ISK',
    symbolPosition: 'code',
    name: 'Icelandic Krona',
    decimals: 0,
    fallbackPerUsd: 138,
  },
  BTC: {
    code: 'BTC',
    symbol: '₿',
    symbolPosition: 'prefix',
    name: 'Bitcoin',
    decimals: 6,
    fallbackPerUsd: 1 / 88000,
  },
  ETH: {
    code: 'ETH',
    symbol: 'Ξ',
    symbolPosition: 'prefix',
    name: 'Ethereum',
    decimals: 5,
    fallbackPerUsd: 1 / 3100,
  },
  SOL: {
    code: 'SOL',
    symbol: 'SOL',
    symbolPosition: 'code',
    name: 'Solana',
    decimals: 4,
    fallbackPerUsd: 1 / 210,
  },
});

const WORD_ALIASES: Record<string, string> = createSafeRecord<string>({
  dollar: 'USD',
  dollars: 'USD',
  usd: 'USD',
  buck: 'USD',
  bucks: 'USD',
  euro: 'EUR',
  euros: 'EUR',
  eur: 'EUR',
  gbp: 'GBP',
  sterling: 'GBP',
  quid: 'GBP',
  sek: 'SEK',
  krona: 'SEK',
  kronor: 'SEK',
  nok: 'NOK',
  dkk: 'DKK',
  chf: 'CHF',
  franc: 'CHF',
  francs: 'CHF',
  jpy: 'JPY',
  yen: 'JPY',
  cad: 'CAD',
  aud: 'AUD',
  nzd: 'NZD',
  cny: 'CNY',
  rmb: 'CNY',
  yuan: 'CNY',
  hkd: 'HKD',
  sgd: 'SGD',
  inr: 'INR',
  rupee: 'INR',
  rupees: 'INR',
  krw: 'KRW',
  won: 'KRW',
  brl: 'BRL',
  reais: 'BRL',
  mxn: 'MXN',
  peso: 'MXN',
  pesos: 'MXN',
  zar: 'ZAR',
  pln: 'PLN',
  zloty: 'PLN',
  czk: 'CZK',
  huf: 'HUF',
  try: 'TRY',
  lira: 'TRY',
  ils: 'ILS',
  shekel: 'ILS',
  shekels: 'ILS',
  aed: 'AED',
  dirham: 'AED',
  dirhams: 'AED',
  sar: 'SAR',
  thb: 'THB',
  baht: 'THB',
  twd: 'TWD',
  php: 'PHP',
  idr: 'IDR',
  myr: 'MYR',
  isk: 'ISK',
  btc: 'BTC',
  bitcoin: 'BTC',
  bitcoins: 'BTC',
  eth: 'ETH',
  ether: 'ETH',
  ethereum: 'ETH',
  sol: 'SOL',
  solana: 'SOL',
});

export const SYMBOL_TO_CURRENCY: Record<string, string> = createSafeRecord<string>({
  CA$: 'CAD',
  A$: 'AUD',
  NZ$: 'NZD',
  HK$: 'HKD',
  NT$: 'TWD',
  MX$: 'MXN',
  'CN¥': 'CNY',
  R$: 'BRL',
  S$: 'SGD',
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
  '₩': 'KRW',
  '₺': 'TRY',
  '₪': 'ILS',
  '฿': 'THB',
  '₱': 'PHP',
  '₿': 'BTC',
  Ξ: 'ETH',
  zł: 'PLN',
  Kč: 'CZK',
});

export function resolveCurrency(token: string, defaultCurrency = 'USD'): string | null {
  if (Object.hasOwn(SYMBOL_TO_CURRENCY, token)) {
    if (
      token === '$' &&
      ['CAD', 'AUD', 'NZD', 'HKD', 'SGD', 'MXN', 'TWD'].includes(defaultCurrency)
    ) {
      return defaultCurrency;
    }
    return SYMBOL_TO_CURRENCY[token];
  }
  const upper = token.toUpperCase();
  if (Object.hasOwn(CURRENCIES, upper)) {
    // Auto-registered ISO codes (e.g. ALL, TOP, CUP) collide with words, so require exact uppercase.
    if (DYNAMIC_CODES.has(upper) && token !== upper) return null;
    return upper;
  }
  const lower = token.toLowerCase();
  if (lower === 'kr') {
    if (['SEK', 'NOK', 'DKK', 'ISK'].includes(defaultCurrency)) {
      return defaultCurrency;
    }
    return 'SEK';
  }
  return Object.hasOwn(WORD_ALIASES, lower) ? WORD_ALIASES[lower] : null;
}

/** ISO codes added at runtime from the FX feed (not in the curated CURRENCIES table). */
const DYNAMIC_CODES = new Set<string>();
const UNHYDRATED_CODES = new Set<string>();
let cachedDisplayNames: Intl.DisplayNames | null | undefined;

function getCurrencyDisplayNames(): Intl.DisplayNames | null {
  if (cachedDisplayNames !== undefined) return cachedDisplayNames;
  try {
    cachedDisplayNames = new Intl.DisplayNames(['en'], { type: 'currency' });
  } catch {
    cachedDisplayNames = null;
  }
  return cachedDisplayNames;
}

function enrichCurrencyMetadata(code: string): void {
  const info = CURRENCIES[code];
  if (!info) return;
  let symbol = code;
  let decimals = 2;
  try {
    const nf = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
    });
    const part = nf.formatToParts(1).find((p) => p.type === 'currency')?.value;
    if (part && !/^[A-Z]{3}$/.test(part) && !Object.hasOwn(SYMBOL_TO_CURRENCY, part)) {
      symbol = part;
    }
    decimals = nf.resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    // Unknown to Intl: keep code as symbol
  }
  const name = getCurrencyDisplayNames()?.of(code);
  info.symbol = symbol;
  info.symbolPosition = symbol === code ? 'code' : 'prefix';
  info.name = name && name !== code ? name : code;
  info.decimals = decimals;
  UNHYDRATED_CODES.delete(code);
}

/** Lazily resolves Intl metadata for a single currency code on first formatting/display access. */
export function getCurrencyInfo(code: string): CurrencyInfo | undefined {
  const upper = code.toUpperCase();
  if (!Object.hasOwn(CURRENCIES, upper)) return undefined;
  if (UNHYDRATED_CODES.has(upper)) {
    enrichCurrencyMetadata(upper);
  }
  return CURRENCIES[upper];
}

/** Returns true if a registered currency has already had its Intl metadata resolved. */
export function isCurrencyHydrated(code: string): boolean {
  const upper = code.toUpperCase();
  return Object.hasOwn(CURRENCIES, upper) && !UNHYDRATED_CODES.has(upper);
}

/** Synchronously hydrates Intl display metadata for all dynamic currencies (called when pickers open). */
export function hydrateAllCurrencies(): void {
  if (UNHYDRATED_CODES.size === 0) return;
  for (const code of Array.from(UNHYDRATED_CODES)) {
    enrichCurrencyMetadata(code);
  }
  UNHYDRATED_CODES.clear();
}

export const flushCurrencyMetadataEnrichment = hydrateAllCurrencies;

export function isDynamicCurrency(token: string): boolean {
  const upper = token.toUpperCase();
  return token === upper && DYNAMIC_CODES.has(upper);
}

/** Adds every ISO code returned by the FX feed so all currencies are usable immediately,
 *  without invoking Intl.DisplayNames or Intl.NumberFormat until needed. */
export function registerCurrencies(codes: Iterable<string>): void {
  for (const code of codes) {
    if (!/^[A-Z]{3}$/.test(code) || Object.hasOwn(CURRENCIES, code)) continue;
    CURRENCIES[code] = {
      code,
      symbol: code,
      symbolPosition: 'code',
      name: code,
      decimals: 2,
      fallbackPerUsd: 1,
    };
    DYNAMIC_CODES.add(code);
    UNHYDRATED_CODES.add(code);
  }
}

export interface ExchangeRatesState {
  rates: Record<string, number>;
  updatedAt: string | null;
  source: 'live' | 'cached' | 'offline';
  /** When the provider publishes its next daily update (+1h buffer). */
  nextUpdateAt?: string | null;
}

const FX_STORAGE_KEY = 'onc-fx-rates-v2';
const FIAT_URL = 'https://open.er-api.com/v6/latest/USD';
const CRYPTO_URL = 'https://api.coinbase.com/v2/exchange-rates?currency=USD';
const CRYPTO_CODES = ['BTC', 'ETH', 'SOL'];
/** Never hit the providers more than once per 12h. */
export const FX_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;
let memoryFxCache: ExchangeRatesState | null = null;

export function getInitialRates(persist = true): ExchangeRatesState {
  const base: Record<string, number> = {};
  for (const [code, info] of Object.entries(CURRENCIES)) {
    base[code] = info.fallbackPerUsd;
  }
  if (!persist) {
    return memoryFxCache ?? { rates: base, updatedAt: null, nextUpdateAt: null, source: 'offline' };
  }
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FX_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as {
        rates: Record<string, number>;
        updatedAt: string;
        nextUpdateAt?: string | null;
      };
      if (parsed && parsed.rates && typeof parsed.rates.EUR === 'number') {
        registerCurrencies(Object.keys(parsed.rates));
        const safeRates = createSafeRecord<number>(base);
        for (const [k, v] of Object.entries(parsed.rates)) {
          if (/^[A-Z]{3}$/.test(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
            safeRates[k] = v;
          }
        }
        return {
          rates: safeRates,
          updatedAt: parsed.updatedAt,
          nextUpdateAt: parsed.nextUpdateAt ?? null,
          source: 'cached',
        };
      }
    }
  } catch {
    // Ignore storage errors
  }
  return { rates: base, updatedAt: null, nextUpdateAt: null, source: 'offline' };
}

/** True if we fetched less than 12h ago (manual sync is then answered from cache). */
export function isWithinMinInterval(state: ExchangeRatesState, now = Date.now()): boolean {
  if (!state.updatedAt) return false;
  return now - new Date(state.updatedAt).getTime() < FX_MIN_INTERVAL_MS;
}

/**
 * Auto-sync rule: once a day, the hour after the provider's daily publish
 * (open.er-api.com publishes ~00:00–00:20 UTC and tells us `time_next_update_utc`),
 * and never more often than every 12h.
 */
export function isAutoSyncDue(state: ExchangeRatesState, now = Date.now()): boolean {
  if (!state.updatedAt) return true;
  if (isWithinMinInterval(state, now)) return false;
  const next = state.nextUpdateAt
    ? new Date(state.nextUpdateAt).getTime()
    : new Date(state.updatedAt).getTime() + ONE_DAY_MS;
  return now >= next;
}

async function fetchCryptoRates(): Promise<Record<string, number>> {
  try {
    const res = await fetch(CRYPTO_URL);
    if (!res.ok) return {};
    const data = (await res.json()) as { data?: { rates?: Record<string, string> } };
    const out: Record<string, number> = {};
    for (const code of CRYPTO_CODES) {
      const v = Number(data.data?.rates?.[code]);
      if (Number.isFinite(v) && v > 0) out[code] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export async function fetchLiveExchangeRates(persist = true): Promise<ExchangeRatesState | null> {
  try {
    const [response, crypto] = await Promise.all([fetch(FIAT_URL), fetchCryptoRates()]);
    if (!response.ok) return null;
    const data = (await response.json()) as {
      result?: string;
      rates?: Record<string, number>;
      time_next_update_unix?: number;
    };
    if (!data.rates || typeof data.rates.EUR !== 'number') return null;

    registerCurrencies(Object.keys(data.rates));
    const merged: Record<string, number> = Object.create(null) as Record<string, number>;
    for (const [code, info] of Object.entries(CURRENCIES)) {
      const cryptoRate = Object.hasOwn(crypto, code) ? crypto[code] : undefined;
      const fiatRate = Object.hasOwn(data.rates, code) ? data.rates[code] : undefined;
      merged[code] = cryptoRate ?? fiatRate ?? info.fallbackPerUsd;
    }
    const now = Date.now();
    const updatedAt = new Date(now).toISOString();
    const nextUpdateAt = new Date(
      data.time_next_update_unix
        ? data.time_next_update_unix * 1000 + ONE_HOUR_MS
        : now + ONE_DAY_MS
    ).toISOString();
    const liveState: ExchangeRatesState = {
      rates: merged,
      updatedAt,
      nextUpdateAt,
      source: 'live',
    };
    memoryFxCache = liveState;
    if (persist) {
      try {
        localStorage.setItem(
          FX_STORAGE_KEY,
          JSON.stringify({ rates: merged, updatedAt, nextUpdateAt })
        );
      } catch {
        // Ignore storage quota errors
      }
    }
    return liveState;
  } catch {
    return null;
  }
}

export function convertCurrency(
  amount: number,
  fromCode: string,
  toCode: string,
  rates: Record<string, number>
): number {
  const from = fromCode.toUpperCase();
  const to = toCode.toUpperCase();
  if (from === to) return amount;
  const fromRate =
    (Object.hasOwn(rates, from) ? rates[from] : undefined) ??
    (Object.hasOwn(CURRENCIES, from) ? CURRENCIES[from].fallbackPerUsd : undefined) ??
    1;
  const toRate =
    (Object.hasOwn(rates, to) ? rates[to] : undefined) ??
    (Object.hasOwn(CURRENCIES, to) ? CURRENCIES[to].fallbackPerUsd : undefined) ??
    1;
  const inUsd = amount / fromRate;
  return inUsd * toRate;
}
