import React, {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { UNIT_CATEGORIES, UNIT_LIST_PUBLIC, unitDisplayName } from '../engine/units';
import { CURRENCIES, hydrateAllCurrencies } from '../engine/currencies';
import { useToolbarFocusFallback } from '../hooks/useToolbarFocusFallback';
import { useHorizontalScrollFade } from '../hooks/useHorizontalScrollFade';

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
  return [
    ...UNIT_CATEGORIES.flatMap((cat) => byCategory.get(cat.id) ?? []),
    ...BASE_ENTRIES,
  ];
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
  isOpen: boolean;
  placement: 'wing' | 'tray';
  portalTarget: HTMLElement | null;
  onOpenChange: (open: boolean) => void;
  onInsertUnit: (unitSymbol: string) => void;
  onRestoreSheetFocus?: () => void;
}

export const UnitsMenu = React.memo(forwardRef<UnitsMenuHandle, UnitsMenuProps>(
  ({ isOpen, placement, portalTarget, onOpenChange, onInsertUnit, onRestoreSheetFocus }, ref) => {
    const uid = useId().replace(/:/g, '');
    const panelId = `units-menu-${uid}`;
    const searchInputRef = useRef<HTMLInputElement>(null);
    const chipsRef = useRef<HTMLDivElement>(null);
    const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const copiedTimerRef = useRef<number | undefined>(undefined);
    const wasOpenRef = useRef(false);
    const skipNextAutoFocusRef = useRef(false);

    const [query, setQuery] = useState('');
    const [active, setActive] = useState<CategoryId | null>(null);
    const [copiedKey, setCopiedKey] = useState<string | null>(null);
    const [copiedAnnouncement, setCopiedAnnouncement] = useState('');
    const [openCount, setOpenCount] = useState(0);

    useToolbarFocusFallback(chipsRef, 'button.topic-chip');
    useHorizontalScrollFade(chipsRef, isOpen && Boolean(portalTarget), `${openCount}-${placement}`);

    const focusSearchInput = useCallback(() => {
      requestAnimationFrame(() => {
        if (searchInputRef.current) {
          searchInputRef.current.focus({ preventScroll: true });
        } else {
          requestAnimationFrame(() => {
            searchInputRef.current?.focus({ preventScroll: true });
          });
        }
      });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        open: (options?: { focusSearch?: boolean }) => {
          const shouldFocus = options?.focusSearch !== false;
          if (!isOpen) {
            skipNextAutoFocusRef.current = !shouldFocus;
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
      [isOpen, onOpenChange, focusSearchInput]
    );

    // Currencies are registered at runtime by the FX feed, so hydrate metadata & build only when open.
    const entries = useMemo(() => {
      if (!isOpen) return [];
      hydrateAllCurrencies();
      return buildEntries();
    }, [openCount, isOpen]);

    const filtered = useMemo(() => {
      const q = query.trim().toLowerCase();
      const terms = q ? q.split(/\s+/) : null;
      return entries.filter((e) => {
        if (active && e.category !== active) return false;
        if (!terms) return true;
        return terms.every((t) => e.searchText.includes(t));
      });
    }, [entries, query, active]);

    if (!isOpen || !portalTarget) {
      itemRefs.current.length = 0;
    } else if (itemRefs.current.length > filtered.length) {
      itemRefs.current.length = filtered.length;
    }

    useEffect(() => () => window.clearTimeout(copiedTimerRef.current), []);

    useEffect(() => {
      if (isOpen && !wasOpenRef.current) {
        const shouldFocus = !skipNextAutoFocusRef.current;
        skipNextAutoFocusRef.current = false;
        setQuery('');
        setOpenCount((n) => n + 1);
        if (portalTarget && shouldFocus) {
          focusSearchInput();
        }
      }
      wasOpenRef.current = isOpen;
    }, [isOpen, portalTarget, focusSearchInput]);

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

    const handleCloseAndRestoreFocus = () => {
      onOpenChange(false);
      requestAnimationFrame(() => onRestoreSheetFocus?.());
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
          aria-label="Convertible units"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              handleCloseAndRestoreFocus();
            }
          }}
        >
          <div className="symbol-search-bar">
            <search className="symbol-search-box">
              <svg
                className="symbol-search-icon"
                width="12"
                height="12"
                viewBox="0 0 20 20"
                fill="none"
                aria-hidden="true"
              >
                <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.8" />
                <path
                  d="M13.5 13.5L17 17"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                spellCheck={false}
                autoComplete="off"
                className="symbol-search-input"
                data-tour-target="units-search"
                placeholder="Search units (km, cup, GB, °F)…"
                aria-label="Search units"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filtered.length > 0) {
                    e.preventDefault();
                    onInsertUnit(filtered[0].symbol);
                  } else if (e.key === 'ArrowDown' && filtered.length > 0) {
                    e.preventDefault();
                    itemRefs.current[0]?.focus({ preventScroll: true });
                  }
                }}
              />
              {query.length > 0 && (
                <button
                  type="button"
                  className="search-clear-btn"
                  aria-label="Clear unit search"
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M4 4l8 8M12 4l-8 8"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              )}
            </search>

            <button
              type="button"
              className="icon-btn popover-close-btn"
              data-tour-target="units-close"
              aria-label="Close units"
              onClick={handleCloseAndRestoreFocus}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M4 4l8 8M12 4l-8 8"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>

          <div
            ref={chipsRef}
            className="help-topics-bar units-topics-bar"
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
                      <li
                        className={`units-group-label tok-unit-${e.category}`}
                        aria-hidden="true"
                      >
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
                        onKeyDown={(ev) => {
                          if (ev.key === 'ArrowDown') {
                            ev.preventDefault();
                            itemRefs.current[Math.min(i + 1, filtered.length - 1)]?.focus({
                              preventScroll: true,
                            });
                          } else if (ev.key === 'ArrowUp') {
                            ev.preventDefault();
                            if (i === 0) searchInputRef.current?.focus({ preventScroll: true });
                            else itemRefs.current[i - 1]?.focus({ preventScroll: true });
                          }
                        }}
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
  }
));
UnitsMenu.displayName = 'UnitsMenu';
