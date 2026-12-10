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
import { MATH_SYMBOLS, MathSymbolItem } from '../data/mathSymbols';
import { useToolbarFocusFallback } from '../hooks/useToolbarFocusFallback';

const SYMBOL_SEARCH_TEXT = new Map<string, string>(
  MATH_SYMBOLS.map((item) => [
    item.id,
    [item.glyph, item.name, item.example, ...item.keywords].join(' ').toLowerCase(),
  ])
);

export interface SymbolToolbarHandle {
  openPicker: (options?: { focusSearch?: boolean }) => void;
  closePicker: () => void;
  setSearchQuery: (nextQuery: string) => void;
}

interface SymbolToolbarProps {
  isOpen: boolean;
  placement: 'wing' | 'tray';
  portalTarget: HTMLElement | null;
  onOpenChange: (open: boolean) => void;
  onInsertSymbol: (symbol: string) => void;
  onRestoreSheetFocus?: () => void;
  /** Rendered right after the /char button (e.g. /units and /help). */
  afterCharSlot?: React.ReactNode;
}

export const SymbolToolbar = React.memo(forwardRef<SymbolToolbarHandle, SymbolToolbarProps>(
  (
    {
      isOpen,
      placement,
      portalTarget,
      onOpenChange,
      onInsertSymbol,
      onRestoreSheetFocus,
      afterCharSlot,
    },
    ref
  ) => {
    const uid = useId().replace(/:/g, '');
    const panelId = `more-symbols-${uid}`;
    const toolbarRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const suppressAutoFocusRef = useRef(false);
    const wasOpenRef = useRef(false);

    const [query, setQuery] = useState('');

    const hasMore = MATH_SYMBOLS.length > 0;

    const filteredSymbols = useMemo(() => {
      const q = query.trim().toLowerCase();
      if (!q) return MATH_SYMBOLS;
      const terms = q.split(/\s+/);
      return MATH_SYMBOLS.filter((item) => {
        const hay = SYMBOL_SEARCH_TEXT.get(item.id) ?? '';
        return terms.every((term) => hay.includes(term));
      });
    }, [query]);

    if (!isOpen || !portalTarget) {
      itemRefs.current.length = 0;
    } else if (itemRefs.current.length > filteredSymbols.length) {
      itemRefs.current.length = filteredSymbols.length;
    }

    const firstCurrencyIndex = filteredSymbols.findIndex((s) => s.keywords.includes('currency'));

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
        openPicker: (options) => {
          const shouldFocus = options?.focusSearch !== false;
          suppressAutoFocusRef.current = !shouldFocus;
          if (!isOpen) {
            setQuery('');
            onOpenChange(true);
          } else if (shouldFocus) {
            focusSearchInput();
          }
        },
        closePicker: () => {
          suppressAutoFocusRef.current = false;
          if (isOpen) {
            onOpenChange(false);
          }
        },
        setSearchQuery: (nextQuery: string) => {
          setQuery(nextQuery);
        },
      }),
      [isOpen, onOpenChange, focusSearchInput]
    );

    useToolbarFocusFallback(toolbarRef, 'button.sym-btn');

    // Focus search input when opening (unless suppressed by the live tutorial)
    useEffect(() => {
      if (isOpen && !wasOpenRef.current) {
        const skipFocus = suppressAutoFocusRef.current;
        suppressAutoFocusRef.current = false;
        if (!skipFocus && portalTarget) {
          focusSearchInput();
        }
      } else if (!isOpen) {
        suppressAutoFocusRef.current = false;
      }
      wasOpenRef.current = isOpen;
    }, [isOpen, portalTarget, focusSearchInput]);

    const handleToggleButtonClick = () => {
      if (isOpen) {
        onOpenChange(false);
        requestAnimationFrame(() => {
          onRestoreSheetFocus?.();
        });
      } else {
        suppressAutoFocusRef.current = false;
        setQuery('');
        onOpenChange(true);
      }
    };

    const handlePickSymbol = (item: MathSymbolItem) => {
      onInsertSymbol(item.insert);
    };

    const handleCloseAndRestoreFocus = () => {
      onOpenChange(false);
      requestAnimationFrame(() => {
        onRestoreSheetFocus?.();
      });
    };

    const panel =
      hasMore && isOpen && portalTarget ? (
        <aside
          id={panelId}
          className={`${
            placement === 'wing' ? 'calc-side-wing calc-wing-left' : 'calc-bottom-tray'
          } char-panel`}
          aria-label="Search mathematical symbols and operators"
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
                data-tour-target="char-search"
                placeholder="Search symbols (deg, root, pi, eur)…"
                aria-label="Search symbols and operators"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && filteredSymbols.length > 0) {
                    e.preventDefault();
                    handlePickSymbol(filteredSymbols[0]);
                  } else if (e.key === 'ArrowDown' && filteredSymbols.length > 0) {
                    e.preventDefault();
                    itemRefs.current[0]?.focus({ preventScroll: true });
                  }
                }}
              />
              {query.length > 0 && (
                <button
                  type="button"
                  className="search-clear-btn"
                  aria-label="Clear symbol search"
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
              data-tour-target="char-close"
              aria-label="Close symbols"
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

          <div className="symbol-list">
            {filteredSymbols.length === 0 ? (
              <div className="symbol-empty">No matching symbol</div>
            ) : (
              filteredSymbols.map((item, index) => (
                <button
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[index] = el;
                  }}
                  type="button"
                  className={`symbol-list-item${
                    !query && index === firstCurrencyIndex ? ' is-group-start' : ''
                  }`}
                  data-tour-target={`char-item-${item.id}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handlePickSymbol(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      const next =
                        itemRefs.current[Math.min(index + 1, filteredSymbols.length - 1)];
                      next?.focus({ preventScroll: true });
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      if (index === 0) searchInputRef.current?.focus({ preventScroll: true });
                      else itemRefs.current[index - 1]?.focus({ preventScroll: true });
                    }
                  }}
                >
                  <span className="symbol-item-glyph">{item.glyph}</span>
                  <span className="symbol-item-name">{item.name}</span>
                  <span className="symbol-item-example">{item.example}</span>
                </button>
              ))
            )}
          </div>
        </aside>
      ) : null;

    return (
      <>
        <div
          ref={toolbarRef}
          className="symbol-toolbar"
          role="toolbar"
          aria-label="Commands"
          {...({ focusgroup: 'toolbar wrap' } as React.HTMLAttributes<HTMLDivElement>)}
        >
          {hasMore && (
            <>
              <button
                type="button"
                className="sym-btn sym-more-btn"
                data-tour-target="char-btn"
                title="Search symbols & operators (/char)"
                aria-label="/char — Search math symbols"
                aria-expanded={isOpen}
                aria-controls={isOpen ? panelId : undefined}
                onClick={handleToggleButtonClick}
              >
                /char
              </button>
              {afterCharSlot}
            </>
          )}
        </div>

        {panel && portalTarget ? createPortal(panel, portalTarget) : null}
      </>
    );
  }
));
SymbolToolbar.displayName = 'SymbolToolbar';
