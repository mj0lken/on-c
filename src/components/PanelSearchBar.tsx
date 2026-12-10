import type React from 'react';

export interface PanelSearchBarProps {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (next: string) => void;
  placeholder: string;
  inputAriaLabel: string;
  clearAriaLabel: string;
  inputTourTarget?: string;
  onInputKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onClose?: () => void;
  closeAsDialogForm?: boolean;
  closeAriaLabel?: string;
  closeTourTarget?: string;
}

/**
 * Unified compact search bar used across `/char`, `/units`, `/help`, and the
 * Settings currency selector so every searchable surface shares identical look & feel.
 */
export const PanelSearchBar: React.FC<PanelSearchBarProps> = ({
  inputRef,
  query,
  onQueryChange,
  placeholder,
  inputAriaLabel,
  clearAriaLabel,
  inputTourTarget,
  onInputKeyDown,
  onClose,
  closeAsDialogForm = false,
  closeAriaLabel,
  closeTourTarget,
}) => {
  const closeIcon = (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );

  return (
    <div className="compact-search-bar">
      <search className="compact-search-box">
        <svg
          className="compact-search-icon"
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
          ref={inputRef}
          type="text"
          spellCheck={false}
          autoComplete="off"
          className="compact-search-input"
          data-tour-target={inputTourTarget}
          placeholder={placeholder}
          aria-label={inputAriaLabel}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={onInputKeyDown}
        />
        {query.length > 0 && (
          <button
            type="button"
            className="search-clear-btn"
            aria-label={clearAriaLabel}
            onClick={() => {
              onQueryChange('');
              inputRef.current?.focus({ preventScroll: true });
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

      {closeAsDialogForm ? (
        <form method="dialog" className="help-close-form">
          <button
            type="submit"
            className="icon-btn popover-close-btn"
            data-tour-target={closeTourTarget}
            aria-label={closeAriaLabel}
          >
            {closeIcon}
          </button>
        </form>
      ) : onClose ? (
        <button
          type="button"
          className="icon-btn popover-close-btn"
          data-tour-target={closeTourTarget}
          aria-label={closeAriaLabel}
          onClick={onClose}
        >
          {closeIcon}
        </button>
      ) : null}
    </div>
  );
};
