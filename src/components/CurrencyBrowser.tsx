import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CURRENCIES, CurrencyInfo, getCurrencyInfo, hydrateAllCurrencies } from '../engine/currencies';

/** Group 1: the big ones, with SEK at the bottom. */
const MAJOR_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CNY', 'CHF', 'CAD', 'AUD', 'SEK'];

/** Group 2: crypto. */
const CRYPTO_CURRENCIES = ['BTC', 'ETH', 'SOL'];

/** Group 3: other commonly used currencies (rough global usage order). */
const COMMON_CURRENCIES = [
  'NOK', 'DKK', 'NZD', 'HKD', 'SGD', 'INR', 'KRW', 'BRL', 'MXN', 'ZAR',
  'PLN', 'CZK', 'HUF', 'ISK', 'TRY', 'ILS', 'AED', 'SAR', 'THB', 'TWD',
  'PHP', 'IDR', 'MYR',
];

const PINNED = [...MAJOR_CURRENCIES, ...CRYPTO_CURRENCIES, ...COMMON_CURRENCIES];
const PINNED_SET = new Set(PINNED);
/** Last code of each pinned tier gets a divider under it. */
const GROUP_ENDS = new Set([
  MAJOR_CURRENCIES.at(-1),
  CRYPTO_CURRENCIES.at(-1),
  COMMON_CURRENCIES.at(-1),
]);

interface SearchableCurrency extends CurrencyInfo {
  searchText: string;
}

const getSortedCurrencies = (): SearchableCurrency[] => {
  const toEntry = (c: CurrencyInfo): SearchableCurrency => ({
    ...c,
    searchText: `${c.code} ${c.name} ${c.symbol}`.toLowerCase(),
  });
  return [
    ...PINNED.filter((c) => Object.hasOwn(CURRENCIES, c)).map((c) => toEntry(CURRENCIES[c])),
    ...Object.values(CURRENCIES)
      .filter((c) => !PINNED_SET.has(c.code))
      .sort((a, b) => a.code.localeCompare(b.code))
      .map(toEntry),
  ];
};

interface CurrencyBrowserProps {
  id?: string;
  value: string;
  onChange: (code: string) => void;
}

/** Searchable selector for the default output currency. */
const CurrencyBrowserInner: React.FC<CurrencyBrowserProps> = ({ id, value, onChange }) => {
  const uid = useId().replace(/:/g, '');
  const popoverId = `currency-browser-${uid}`;
  const btnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);

  // CURRENCIES grows at runtime when the FX feed registers new codes; recompute only while open.
  const [catalogVersion, setCatalogVersion] = useState(0);
  const sorted = useMemo(
    () => (isPopoverOpen ? getSortedCurrencies() : []),
    [isPopoverOpen, catalogVersion]
  );

  const filtered = useMemo(() => {
    if (!isPopoverOpen) return [];
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    const terms = q.split(/\s+/);
    return sorted.filter((c) => terms.every((term) => c.searchText.includes(term)));
  }, [isPopoverOpen, query, sorted]);

  const selectedCode = value.toUpperCase();
  const activeCurrency = getCurrencyInfo(selectedCode);
  const triggerLabel = activeCurrency
    ? activeCurrency.symbol !== activeCurrency.code
      ? `${activeCurrency.code} (${activeCurrency.symbol})`
      : activeCurrency.code
    : selectedCode;

  const selectCurrency = (code: string) => {
    onChange(code);
    try {
      popoverRef.current?.hidePopover();
    } catch {
      // Ignore if already hidden
    }
    btnRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const pop = popoverRef.current;
    const btn = btnRef.current;
    if (!pop || !btn) return;
    const handleToggle = (ev: Event) => {
      const openNow = (ev as ToggleEvent).newState === 'open';
      if (openNow) {
        hydrateAllCurrencies();
        setQuery('');
        setCatalogVersion((v) => v + 1);
      }
      setIsPopoverOpen(openNow);
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        ev.preventDefault();
        try {
          pop.hidePopover();
        } catch {
          // Ignore if already hidden
        }
        btn.focus({ preventScroll: true });
      }
    };
    pop.addEventListener('toggle', handleToggle);
    pop.addEventListener('keydown', handleKeyDown);
    return () => {
      pop.removeEventListener('toggle', handleToggle);
      pop.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useLayoutEffect(() => {
    if (!isPopoverOpen) return;
    const pop = popoverRef.current;
    const btn = btnRef.current;
    if (!pop || !btn) return;
    if (!CSS.supports('position-area', 'block-start')) {
      const t = btn.getBoundingClientRect();
      const m = pop.getBoundingClientRect();
      const fitsBelow = t.bottom + m.height + 6 <= window.innerHeight - 8;
      pop.style.top = `${fitsBelow ? t.bottom + 6 : Math.max(8, t.top - m.height - 6)}px`;
      pop.style.left = `${Math.max(10, Math.min(t.right - m.width, window.innerWidth - m.width - 10))}px`;
    }
    const raf = requestAnimationFrame(() => searchInputRef.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(raf);
  }, [isPopoverOpen]);

  return (
    <>
      <button
        ref={btnRef}
        id={id}
        type="button"
        className="setting-select currency-browser-btn"
        aria-expanded={isPopoverOpen}
        aria-controls={popoverId}
        aria-label={`${triggerLabel} — Default currency: ${activeCurrency ? `${activeCurrency.name} (${activeCurrency.code})` : selectedCode}`}
        {...({ popovertarget: popoverId } as React.ButtonHTMLAttributes<HTMLButtonElement>)}
      >
        {triggerLabel}
      </button>
      <div
        ref={popoverRef}
        id={popoverId}
        className="symbol-more-popover currency-browser-popover"
        aria-label="Choose default currency"
        {...({ popover: 'auto' } as React.HTMLAttributes<HTMLDivElement>)}
      >
        <search className="symbol-search-wrap">
          <svg className="symbol-search-icon" width="12" height="12" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.8" />
            <path d="M13.5 13.5L17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          <input
            ref={searchInputRef}
            type="text"
            spellCheck={false}
            autoComplete="off"
            className="symbol-search-input"
            placeholder="Search currencies (sek, yen, franc)…"
            aria-label="Search currencies"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filtered.length > 0) {
                e.preventDefault();
                selectCurrency(filtered[0].code);
              }
            }}
          />
        </search>
        <ul className="symbol-list" aria-label="Supported currencies" tabIndex={0}>
          {!isPopoverOpen ? null : filtered.length === 0 ? (
            <li className="symbol-empty">No matching currency</li>
          ) : (
            filtered.map((c) => {
              const isSelected = c.code === selectedCode;
              return (
                <li key={c.code} className={!query && GROUP_ENDS.has(c.code) ? 'is-group-end' : undefined}>
                  <button
                    type="button"
                    className={`symbol-list-item currency-option-row ${isSelected ? 'is-selected' : ''}`}
                    aria-pressed={isSelected}
                    title={`Set ${c.code} as default currency`}
                    aria-label={`${c.symbol} ${c.name} ${c.code}${isSelected ? ', selected' : ''}`}
                    onClick={() => selectCurrency(c.code)}
                  >
                    <span className="symbol-item-glyph">{c.symbol}</span>
                    <span className="symbol-item-name">{c.name}</span>
                    <span className="symbol-item-example currency-option-meta">
                      <span>{c.code}</span>
                      <svg
                        className="currency-check-icon"
                        width="11"
                        height="11"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M3 8.5l3 3 7-7"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </>
  );
};

export const CurrencyBrowser = React.memo(CurrencyBrowserInner);
