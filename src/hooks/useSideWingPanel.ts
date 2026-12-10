import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';

interface UseSideWingPanelOptions {
  isOpen: boolean;
  portalTarget: HTMLElement | null;
  itemCount: number;
  onOpenChange: (open: boolean) => void;
  onRestoreSheetFocus?: () => void;
}

/**
 * Shared focus, keyboard navigation, and close-restore lifecycle for the
 * `/char` and `/units` side-wing / bottom-tray panels.
 */
export function useSideWingPanel({
  isOpen,
  portalTarget,
  itemCount,
  onOpenChange,
  onRestoreSheetFocus,
}: UseSideWingPanelOptions) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const wasOpenRef = useRef(false);
  const suppressAutoFocusRef = useRef(false);

  if (!isOpen || !portalTarget) {
    itemRefs.current.length = 0;
  } else if (itemRefs.current.length > itemCount) {
    itemRefs.current.length = itemCount;
  }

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

  const handleCloseAndRestoreFocus = useCallback(() => {
    onOpenChange(false);
    requestAnimationFrame(() => {
      onRestoreSheetFocus?.();
    });
  }, [onOpenChange, onRestoreSheetFocus]);

  const handleAsideKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCloseAndRestoreFocus();
      }
    },
    [handleCloseAndRestoreFocus]
  );

  const handleSearchInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>, onPickFirst: () => void) => {
      if (e.key === 'Enter' && itemCount > 0) {
        e.preventDefault();
        onPickFirst();
      } else if (e.key === 'ArrowDown' && itemCount > 0) {
        e.preventDefault();
        itemRefs.current[0]?.focus({ preventScroll: true });
      }
    },
    [itemCount]
  );

  const handleItemKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        itemRefs.current[Math.min(index + 1, itemCount - 1)]?.focus({ preventScroll: true });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (index === 0) searchInputRef.current?.focus({ preventScroll: true });
        else itemRefs.current[index - 1]?.focus({ preventScroll: true });
      }
    },
    [itemCount]
  );

  return {
    searchInputRef,
    itemRefs,
    suppressAutoFocusRef,
    focusSearchInput,
    handleCloseAndRestoreFocus,
    handleAsideKeyDown,
    handleSearchInputKeyDown,
    handleItemKeyDown,
  };
}
