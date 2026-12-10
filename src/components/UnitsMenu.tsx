import React, { useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { UNIT_CATEGORIES, UNIT_LIST_PUBLIC, unitDisplayName } from '../engine/units';
import { CURRENCIES, hydrateAllCurrencies } from '../engine/currencies';
import { useSideWingPanel } from '../hooks/useSideWingPanel';
import { useToolbarFocusFallback } from '../hooks/useToolbarFocusFallback';
import { useHorizontalScrollFade } from '../hooks/useHorizontalScrollFade';
import { filterBySearchTerms } from '../utils/searchFilter';
import { PanelSearchBar } from './PanelSearchBar';

type CategoryId = (typeof UNIT_CATEGORIES)[number]['id'] | 'bases' | 'currency';

interface UnitEntry {
  key: string;
  symbol: string;
  name: string;
  aliases: string;
  category: CategoryId;
  searchText: string;
}

const CATEGORIES: Array<{ id: CategoryId; label: string; example: string }> = [
  ...UNIT_CATEGORIES,
  { id: 'bases', label: 'Number bases', example: '255 in hex' },
  { id: 'currency', label: 'Currencies', example: '200 SEK in USD' },
];

const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label])) as Record<
  CategoryId,
  string
>;

const BASE_ENTRIES: UnitEntry[] = [
  {
    key: 'hex',
    symbol: 'hex',
    name: 'Hexadecimal',
    aliases: '0xFF · in hex',
    category: 'bases',
    searchText: `hex hexadecimal 0xff · in hex ${CATEGORY_LABEL.bases}`.toLowerCase(),
  },
  {
    key: 'bin',
    symbol: 'bin',
    name: 'Binary',
    aliases: '0b1010 · in binary',
    category: 'bases',
    searchText: `bin binary 0b1010 · in binary ${CATEGORY_LABEL.bases}`.toLowerCase(),
  },
  {
    key: 'oct',
    symbol: 'oct',
    name: 'Octal',
    aliases: '0o17 · in octal',
    category: 'bases',
    searchText: `oct octal 0o17 · in octal ${CATEGORY_LABEL.bases}`.toLowerCase(),
  },
];

const STATIC_UNIT_ENTRIES: UnitEntry[] = (() => {
  const byCategory = new Map<string, UnitEntry[]>();
  for (const cat of UNIT_CATEGORIES) {
    byCategory.set(cat.id, []);
  }
  for (const u of UNIT_LIST_PUBLIC) {
    const bucket = byCategory.get(u.category);
    if (!bucket) continue;
    const name = unitDisplayName(u);
    const aliases = [...new Set(u.aliases.filter((a) => a !== u.symbol && a.length <= 12))]
      .slice(0, 4)
      .join(', ');
    const category = u.category as CategoryId;
    bucket.push({
      key: `${u.category}-${u.id}`,
      symbol: u.symbol,
      name,
      aliases,
      category,
      searchText: `${u.symbol} ${name} ${aliases} ${CATEGORY_LABEL[category]}`.toLowerCase(),
    });
  }
  return [...UNIT_CATEGORIES.flatMap((cat) => byCategory.get(cat.id) ?? []), ...BASE_ENTRIES];
})();

const buildEntries = (): UnitEntry[] => [
  ...STATIC_UNIT_ENTRIES,
  ...Object.values(CURRENCIES).map((c) => {
    const aliases = c.symbol !== c.code ? c.symbol : '';
    return {
      key: `currency-${c.code}`,
      symbol: c.code,
      name: c.name,
      aliases,
      category: 'currency' as CategoryId,
      searchText: `${c.code} ${c.name} ${aliases} ${CATEGORY_LABEL.currency}`.toLowerCase(),
    };
  }),
];

/** `/units` reference: searchable, category-filtered list of convertible units; click inserts at cursor, copy icon copies. */
export interface UnitsMenuHandle {
  open: (options?: { focusSearch?: boolean }) => void;
  setDemoFilter: (query: string, category?: string | null) => void;
  close: () => void;
}

interface UnitsMenuProps {
  ref?: React.Ref<UnitsMenuHandle>;
  isOpen: boolean;
  placement: 'wing' | 'tray';
  portalTarget: HTMLElement | null;
  onOpenChange: (open: boolean) => void;
  onInsertUnit: (unitSymbol: string) => void;
  onRestoreSheetFocus?: () => void;
}

export const UnitsMenu = React.memo(function UnitsMenu({
  ref,
  isOpen,
  placement,
  portalTarget,
  onOpenChange,
  onInsertUnit,
  onRestoreSheetFocus,
}: UnitsMenuProps) {
  const uid = useId().replace(/:/g, '');
  const panelId = `units-menu-${uid}`;
  const chipsRef = useRef<HTMLDivElement>(null);
  const copiedTimerRef = useRef<number | undefined>(undefined);
  const wasOpenForResetRef = useRef(false);

  const [query, setQuery] = useState('');
  const [active, setActive] = useState<CategoryId | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copiedAnnouncement, setCopiedAnnouncement] = useState('');
  const [openCount, setOpenCount] = useState(0);

  // Currencies are registered at runtime by the FX feed, so hydrate metadata & build only when open.
  const entries = useMemo(() => {
    if (!isOpen) return [];
    hydrateAllCurrencies();
    return buildEntries();
  }, [openCount, isOpen]);

  const filtered = useMemo(() => {
    const byCat = active ? entries.filter((e) => e.category === active) : entries;
    return filterBySearchTerms(byCat, query, (e) => e.searchText);
  }, [entries, query, active]);

  const {
    searchInputRef,
    itemRefs,
    suppressAutoFocusRef,
    focusSearchInput,
    handleCloseAndRestoreFocus,
    handleAsideKeyDown,
    handleSearchInputKeyDown,
    handleItemKeyDown,
  } = useSideWingPanel({
    isOpen,
    portalTarget,
    itemCount: filtered.length,
    onOpenChange,
    onRestoreSheetFocus,
  });

  useToolbarFocusFallback(chipsRef, 'button.topic-chip', isOpen && Boolean(portalTarget));
  useHorizontalScrollFade(chipsRef, isOpen && Boolean(portalTarget), `${openCount}-${placement}`);

  useImperativeHandle(
    ref,
    () => ({
      open: (options?: { focusSearch?: boolean }) => {
        const shouldFocus = options?.focusSearch !== false;
        if (!isOpen) {
          suppressAutoFocusRef.current = !shouldFocus;
          setQuery('');
          setActive(null);
          setOpenCount((n) => n + 1);
          onOpenChange(true);
        } else if (shouldFocus) {
          focusSearchInput();
        }
      },
      setDemoFilter: (nextQuery: string, nextCategory?: string | null) => {
        setQuery(nextQuery);
        if (nextCategory !== undefined) {
          setActive((nextCategory as CategoryId | null) ?? null);
        }
      },
      close: () => {
        if (isOpen) {
          onOpenChange(false);
        }
      },
    }),
    [isOpen, onOpenChange, focusSearchInput, suppressAutoFocusRef]
  );

  useEffect(() => () => window.clearTimeout(copiedTimerRef.current), []);

  useEffect(() => {
    if (isOpen && !wasOpenForResetRef.current) {
      setQuery('');
      setOpenCount((n) => n + 1);
    }
    wasOpenForResetRef.current = isOpen;
  }, [isOpen]);

  const handleToggleButtonClick = () => {
    if (isOpen) {
      onOpenChange(false);
      requestAnimationFrame(() => onRestoreSheetFocus?.());
    } else {
      setQuery('');
      setOpenCount((n) => n + 1);
      onOpenChange(true);
    }
  };

  const copy = async (entry: UnitEntry) => {
    try {
      await navigator.clipboard.writeText(entry.symbol);
    } catch {
      return;
    }
    setCopiedKey(entry.key);
    setCopiedAnnouncement(`Copied ${entry.symbol}`);
    window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedKey(null);
      setCopiedAnnouncement('');
    }, 1200);
  };

  const activeMeta = CATEGORIES.find((c) => c.id === active);

  const panel =
    isOpen && portalTarget ? (
      <aside
        id={panelId}
        className={`${
          placement === 'wing' ? 'calc-side-wing calc-wing-right' : 'calc-bottom-tray'
        } units-panel`}
        data-calc-surface=""
        aria-label="Convertible units"
        onKeyDown={handleAsideKeyDown}
      >
        <PanelSearchBar
          inputRef={searchInputRef}
          query={query}
          onQueryChange={setQuery}
          placeholder="Search units (km, cup, GB, °F)…"
          inputAriaLabel="Search units"
          clearAriaLabel="Clear unit search"
          inputTourTarget="units-search"
          onInputKeyDown={(e) =>
            handleSearchInputKeyDown(e, () => onInsertUnit(filtered[0].symbol))
          }
          onClose={handleCloseAndRestoreFocus}
          closeAriaLabel="Close units"
          closeTourTarget="units-close"
        />

        <div
          ref={chipsRef}
          className="help-topics-bar scroll-fade-x units-topics-bar"
          role="toolbar"
          aria-label="Unit categories"
          {...({ focusgroup: 'toolbar wrap' } as React.HTMLAttributes<HTMLDivElement>)}
        >
          <button
            type="button"
            className="topic-chip"
            aria-pressed={active === null}
            onClick={(e) => {
              setActive(null);
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }}
          >
            All
          </button>
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`topic-chip units-chip tok-unit-${c.id}`}
              data-tour-target={`units-chip-${c.id}`}
              aria-pressed={active === c.id}
              title={`e.g. ${c.example}`}
              onClick={(e) => {
                setActive(active === c.id ? null : c.id);
                e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              }}
            >
              {c.label}
            </button>
          ))}
        </div>

        {activeMeta && (
          <div className="units-hint">
            Converts within {activeMeta.label.toLowerCase()} · e.g.{' '}
            <code>{activeMeta.example}</code>
          </div>
        )}

        <ul className="symbol-list units-list" aria-label="Units">
          {filtered.length === 0 ? (
            <li className="symbol-empty">No matching unit</li>
          ) : (
            filtered.map((e, i) => {
              const groupStart =
                !active && !query && (i === 0 || filtered[i - 1].category !== e.category);
              return (
                <React.Fragment key={e.key}>
                  {groupStart && (
                    <li className={`units-group-label tok-unit-${e.category}`} aria-hidden="true">
                      {CATEGORY_LABEL[e.category]}
                    </li>
                  )}
                  <li className="units-row-item">
                    <button
                      ref={(el) => {
                        itemRefs.current[i] = el;
                      }}
                      type="button"
                      className="symbol-list-item unit-insert-btn"
                      data-tour-target={`units-item-${e.key}`}
                      title={`Insert ${e.symbol}`}
                      onMouseDown={(ev) => ev.preventDefault()}
                      onClick={(ev) => {
                        if (ev.altKey) {
                          void copy(e);
                          return;
                        }
                        onInsertUnit(e.symbol);
                      }}
                      onKeyDown={(ev) => handleItemKeyDown(ev, i)}
                    >
                      <span className={`symbol-item-glyph units-glyph tok-unit-${e.category}`}>
                        {e.symbol}
                      </span>
                      <span className="symbol-item-name">
                        {e.name}
                        {e.aliases && <span className="units-aliases"> · {e.aliases}</span>}
                      </span>
                      {copiedKey === e.key && (
                        <span className="symbol-item-example unit-copied-badge" aria-hidden="true">
                          Copied
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      className={`unit-copy-btn${copiedKey === e.key ? ' is-copied' : ''}`}
                      aria-label={`Copy ${e.symbol}`}
                      title={`Copy ${e.symbol}`}
                      onMouseDown={(ev) => ev.preventDefault()}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        void copy(e);
                      }}
                    >
                      <svg
                        width="11"
                        height="11"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        {copiedKey === e.key ? (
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
                              x="5"
                              y="5"
                              width="8.5"
                              height="8.5"
                              rx="1.5"
                              stroke="currentColor"
                              strokeWidth="1.4"
                            />
                            <path
                              d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H3A1.5 1.5 0 0 0 1.5 3v6A1.5 1.5 0 0 0 3 10.5h.5"
                              stroke="currentColor"
                              strokeWidth="1.4"
                            />
                          </>
                        )}
                      </svg>
                    </button>
                  </li>
                </React.Fragment>
              );
            })
          )}
        </ul>
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {copiedAnnouncement}
        </div>
      </aside>
    ) : null;

  return (
    <>
      <button
        type="button"
        className="sym-btn sym-more-btn"
        data-tour-target="units-btn"
        title="Units you can convert between (/units)"
        aria-label="/units — Browse convertible units"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        onClick={handleToggleButtonClick}
      >
        /units
      </button>
      {panel && portalTarget ? createPortal(panel, portalTarget) : null}
    </>
  );
});
