import React, { useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MATH_SYMBOLS, type MathSymbolItem } from '../data/mathSymbols';
import { useSideWingPanel } from '../hooks/useSideWingPanel';
import { useToolbarFocusFallback } from '../hooks/useToolbarFocusFallback';
import { filterBySearchTerms } from '../utils/searchFilter';
import { PanelSearchBar } from './PanelSearchBar';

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
  ref?: React.Ref<SymbolToolbarHandle>;
  isOpen: boolean;
  placement: 'wing' | 'tray';
  portalTarget: HTMLElement | null;
  onOpenChange: (open: boolean) => void;
  onInsertSymbol: (symbol: string) => void;
  onRestoreSheetFocus?: () => void;
  /** Rendered right after the /char button (e.g. /units and /help). */
  afterCharSlot?: React.ReactNode;
}

export const SymbolToolbar = React.memo(function SymbolToolbar({
  ref,
  isOpen,
  placement,
  portalTarget,
  onOpenChange,
  onInsertSymbol,
  onRestoreSheetFocus,
  afterCharSlot,
}: SymbolToolbarProps) {
  const uid = useId().replace(/:/g, '');
  const panelId = `more-symbols-${uid}`;
  const toolbarRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState('');

  const hasMore = MATH_SYMBOLS.length > 0;

  const filteredSymbols = useMemo(
    () => filterBySearchTerms(MATH_SYMBOLS, query, (item) => SYMBOL_SEARCH_TEXT.get(item.id) ?? ''),
    [query]
  );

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
    itemCount: filteredSymbols.length,
    onOpenChange,
    onRestoreSheetFocus,
  });

  const firstCurrencyIndex = filteredSymbols.findIndex((s) => s.keywords.includes('currency'));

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
    [isOpen, onOpenChange, focusSearchInput, suppressAutoFocusRef]
  );

  useToolbarFocusFallback(toolbarRef, 'button.sym-btn');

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

  const panel =
    hasMore && isOpen && portalTarget ? (
      <aside
        id={panelId}
        className={`${
          placement === 'wing' ? 'calc-side-wing calc-wing-left' : 'calc-bottom-tray'
        } char-panel`}
        data-calc-surface=""
        aria-label="Search mathematical symbols and operators"
        onKeyDown={handleAsideKeyDown}
      >
        <PanelSearchBar
          inputRef={searchInputRef}
          query={query}
          onQueryChange={setQuery}
          placeholder="Search symbols (deg, root, pi, eur)…"
          inputAriaLabel="Search symbols and operators"
          clearAriaLabel="Clear symbol search"
          inputTourTarget="char-search"
          onInputKeyDown={(e) =>
            handleSearchInputKeyDown(e, () => handlePickSymbol(filteredSymbols[0]))
          }
          onClose={handleCloseAndRestoreFocus}
          closeAriaLabel="Close symbols"
          closeTourTarget="char-close"
        />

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
                onKeyDown={(e) => handleItemKeyDown(e, index)}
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
});
