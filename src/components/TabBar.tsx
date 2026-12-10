import React, { useEffect, useId, useRef, useState } from 'react';
import type { CalculatorTab } from '../types';
import { useHorizontalScrollFade } from '../hooks/useHorizontalScrollFade';
import { ensureInterestForPolyfill } from '../utils/interestFor';

interface TabBarProps {
  tabs: CalculatorTab[];
  activeTabId: string;
  canCloseActiveTab: boolean;
  isTabWorthArchiving?: (tab: CalculatorTab) => boolean;
  isTauri?: boolean;
  updateAvailableVersion?: string | null;
  isInstallingUpdate?: boolean;
  onReviewUpdate?: () => void;
  onSelectTab: (tabId: string) => void;
  onAddTab: () => void;
  onCloseTab: (tabId: string) => void;
  onRenameTab: (tabId: string, newTitle: string) => void;
  onFlipToSettings: () => void;
}

const TabBarInner: React.FC<TabBarProps> = ({
  tabs,
  activeTabId,
  canCloseActiveTab,
  isTabWorthArchiving,
  isTauri = false,
  updateAvailableVersion = null,
  isInstallingUpdate = false,
  onReviewUpdate,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onRenameTab,
  onFlipToSettings,
}) => {
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const tabRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const tablistRef = useRef<HTMLDivElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const updateTipId = `update-tip-${useId().replace(/:/g, '')}`;

  const tabsLayoutKey = `${activeTabId}:${tabs.map((t) => `${t.id}:${t.title}`).join('|')}`;
  useHorizontalScrollFade(tablistRef, true, tabsLayoutKey);

  const hasNativeFocusGroup =
    typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;

  useEffect(() => {
    if (isTauri && updateAvailableVersion && !isInstallingUpdate && typeof window !== 'undefined') {
      const wireFn = (window as unknown as { __wireInterestHints?: () => void })
        .__wireInterestHints;
      wireFn?.();
      void ensureInterestForPolyfill().then(() => {
        wireFn?.();
      });
    }
  }, [isTauri, updateAvailableVersion, isInstallingUpdate]);

  const updateTipCoords = (btn: HTMLButtonElement) => {
    const popoverEl = document.getElementById(updateTipId);
    if (!popoverEl) return;
    const r = btn.getBoundingClientRect();
    const topPos = r.bottom + 6;
    const rightPos = Math.max(10, window.innerWidth - r.right - 12);
    popoverEl.style.setProperty('--tip-top', `${topPos}px`);
    popoverEl.style.setProperty('--tip-right', `${rightPos}px`);
  };

  const handleWindowAction = async (action: 'close' | 'minimize' | 'zoom') => {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      if (action === 'close') await win.close();
      else if (action === 'minimize') await win.minimize();
      else await win.toggleMaximize();
    } catch {
      // No-op in web browser
    }
  };

  useEffect(() => {
    const activeBtn = tabRefs.current.get(activeTabId);
    if (activeBtn) {
      try {
        activeBtn.scrollIntoView({
          block: 'nearest',
          inline: 'nearest',
          ...({ container: 'nearest' } as ScrollIntoViewOptions),
        });
      } catch {
        activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }, [activeTabId, tabs.length]);

  useEffect(() => {
    if (editingTabId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [editingTabId]);

  const commitRename = () => {
    if (editingTabId) {
      onRenameTab(editingTabId, draftTitle.trim());
      setEditingTabId(null);
    }
  };

  const handleTabKeyDown = (
    e: React.KeyboardEvent,
    index: number,
    tab: CalculatorTab,
    canCloseThisTab: boolean
  ) => {
    if (!hasNativeFocusGroup && e.key === 'ArrowRight') {
      const next = tabs[(index + 1) % tabs.length];
      if (next) {
        e.preventDefault();
        onSelectTab(next.id);
        tabRefs.current.get(next.id)?.focus();
      }
    } else if (!hasNativeFocusGroup && e.key === 'ArrowLeft') {
      const prev = tabs[(index - 1 + tabs.length) % tabs.length];
      if (prev) {
        e.preventDefault();
        onSelectTab(prev.id);
        tabRefs.current.get(prev.id)?.focus();
      }
    } else if (!hasNativeFocusGroup && e.key === 'Home') {
      const first = tabs[0];
      if (first) {
        e.preventDefault();
        onSelectTab(first.id);
        tabRefs.current.get(first.id)?.focus();
      }
    } else if (!hasNativeFocusGroup && e.key === 'End') {
      const last = tabs[tabs.length - 1];
      if (last) {
        e.preventDefault();
        onSelectTab(last.id);
        tabRefs.current.get(last.id)?.focus();
      }
    } else if (e.key === 'F2') {
      e.preventDefault();
      setEditingTabId(tab.id);
      setDraftTitle(tab.title);
    } else if (e.key === 'Delete' && canCloseThisTab) {
      e.preventDefault();
      const survivor = tabs[index + 1] ?? tabs[index - 1];
      onCloseTab(tab.id);
      if (survivor) {
        requestAnimationFrame(() => {
          tabRefs.current.get(survivor.id)?.focus();
        });
      }
    }
  };

  return (
    <header className="calc-header" data-tauri-drag-region>
      {/* Row 1: Numi-style borderless title bar with centered "on/c" wordmark */}
      <div className="titlebar-row" data-tauri-drag-region>
        <div className="titlebar-left" data-tauri-drag-region>
          {isTauri && (
            <div className="window-dots" aria-label="Window controls">
              <button
                type="button"
                className="win-dot win-dot-close"
                onClick={() => void handleWindowAction('close')}
                title="Close window"
                aria-label="Close window"
              />
              <button
                type="button"
                className="win-dot win-dot-min"
                onClick={() => void handleWindowAction('minimize')}
                title="Minimize window"
                aria-label="Minimize window"
              />
              <button
                type="button"
                className="win-dot win-dot-zoom"
                onClick={() => void handleWindowAction('zoom')}
                title="Zoom window"
                aria-label="Zoom window"
              />
            </div>
          )}
        </div>

        <span className="onc-wordmark" data-tauri-drag-region>
          on/c
        </span>

        <div className="titlebar-right">
          {updateAvailableVersion &&
            onReviewUpdate &&
            (isInstallingUpdate ? (
              <span
                className="update-spinner-slot"
                title={`Installing on/c v${updateAvailableVersion}…`}
              >
                <progress
                  aria-label={`Installing update version ${updateAvailableVersion}`}
                  className="loading-spinner update-spinner"
                />
              </span>
            ) : (
              <>
                <button
                  type="button"
                  className="icon-btn update-alert-btn"
                  onClick={onReviewUpdate}
                  aria-label={`Update v${updateAvailableVersion} available — review in Settings`}
                  {...({
                    interestfor: updateTipId,
                  } as React.ButtonHTMLAttributes<HTMLButtonElement>)}
                  onPointerEnter={(e) => updateTipCoords(e.currentTarget)}
                  onFocus={(e) => updateTipCoords(e.currentTarget)}
                >
                  <svg
                    className="update-alert-glow"
                    width="15"
                    height="15"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle cx="8" cy="8" r="6.1" stroke="currentColor" strokeWidth="1.9" />
                    <path
                      d="M8 10.9V5.3M5.6 7.6L8 5.15 10.4 7.6"
                      stroke="currentColor"
                      strokeWidth="1.95"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <svg
                    className="update-alert-icon"
                    width="15"
                    height="15"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle cx="8" cy="8" r="6.1" stroke="currentColor" strokeWidth="1.5" />
                    <path
                      d="M8 10.9V5.3M5.6 7.6L8 5.15 10.4 7.6"
                      stroke="currentColor"
                      strokeWidth="1.55"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <div
                  id={updateTipId}
                  className="calc-popover update-hint-popover"
                  data-calc-surface=""
                  popover="hint"
                >
                  v{updateAvailableVersion} available — review in Settings
                </div>
              </>
            ))}

          <button
            type="button"
            className="icon-btn"
            onClick={onAddTab}
            title="New sheet tab (⌘T)"
            aria-label="New sheet tab"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M8 3v10M3 8h10"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className="icon-btn"
            data-tour-target="settings-btn"
            onClick={onFlipToSettings}
            title="Preferences (⌘,)"
            aria-label="Preferences"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.9" />
              <path
                d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>

      {/* Row 2: Borderless minimal tabs strip */}
      <div className="tabs-strip">
        <div
          ref={tablistRef}
          className="tablist-scroller scroll-fade-x"
          role="tablist"
          aria-label="Calculator sheets"
          {...({ focusgroup: 'tablist nomemory' } as React.HTMLAttributes<HTMLDivElement>)}
        >
          {tabs.map((tab, idx) => {
            const isSelected = tab.id === activeTabId;
            const canCloseThisTab =
              tabs.length > 1 ||
              (isSelected ? canCloseActiveTab : Boolean(isTabWorthArchiving?.(tab)));
            return (
              <div
                key={tab.id}
                role="presentation"
                className={`tab-pill ${isSelected ? 'is-selected' : ''} ${canCloseThisTab ? 'is-closable' : ''}`}
              >
                <button
                  ref={(el) => {
                    if (el) tabRefs.current.set(tab.id, el);
                    else tabRefs.current.delete(tab.id);
                  }}
                  type="button"
                  role="tab"
                  id={`tab-${tab.id}`}
                  aria-controls={`tabpanel-${tab.id}`}
                  tabIndex={hasNativeFocusGroup ? undefined : isSelected ? 0 : -1}
                  className="tab-btn"
                  aria-selected={isSelected}
                  {...(isSelected
                    ? ({ focusgroupstart: '' } as React.ButtonHTMLAttributes<HTMLButtonElement>)
                    : {})}
                  onClick={() => onSelectTab(tab.id)}
                  onFocus={() => {
                    if (editingTabId === null && !isSelected) {
                      onSelectTab(tab.id);
                    }
                  }}
                  onDoubleClick={() => {
                    setEditingTabId(tab.id);
                    setDraftTitle(tab.title);
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && canCloseThisTab) {
                      e.preventDefault();
                      onCloseTab(tab.id);
                    }
                  }}
                  onKeyDown={(e) => handleTabKeyDown(e, idx, tab, canCloseThisTab)}
                  title={`${tab.title} — Double-click or F2 to rename${canCloseThisTab ? ', middle-click or Delete to archive & close' : ''}`}
                >
                  <span className="tab-btn-label">{tab.title}</span>
                </button>
                {canCloseThisTab && (
                  <button
                    type="button"
                    className="tab-close-btn"
                    onClick={() => onCloseTab(tab.id)}
                    title={`Close & archive ${tab.title}${isSelected ? ' (⌘W)' : ''}`}
                    aria-label={`Close ${tab.title}`}
                    {...({ focusgroup: 'none' } as React.ButtonHTMLAttributes<HTMLButtonElement>)}
                  >
                    <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path
                        d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {editingTabId && (
          <div className="tab-rename-overlay">
            <input
              ref={renameInputRef}
              type="text"
              className="tab-rename-input"
              value={draftTitle}
              placeholder={tabs.find((t) => t.id === editingTabId)?.shortCode ?? 'Auto title'}
              aria-label="Rename sheet tab"
              maxLength={32}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingTabId(null);
                }
              }}
            />
          </div>
        )}
      </div>
    </header>
  );
};

export const TabBar = React.memo(TabBarInner, (prev, next) => {
  if (
    prev.activeTabId !== next.activeTabId ||
    prev.canCloseActiveTab !== next.canCloseActiveTab ||
    prev.isTabWorthArchiving !== next.isTabWorthArchiving ||
    prev.isTauri !== next.isTauri ||
    prev.updateAvailableVersion !== next.updateAvailableVersion ||
    prev.isInstallingUpdate !== next.isInstallingUpdate ||
    prev.onReviewUpdate !== next.onReviewUpdate ||
    prev.onSelectTab !== next.onSelectTab ||
    prev.onAddTab !== next.onAddTab ||
    prev.onCloseTab !== next.onCloseTab ||
    prev.onRenameTab !== next.onRenameTab ||
    prev.onFlipToSettings !== next.onFlipToSettings ||
    prev.tabs.length !== next.tabs.length
  ) {
    return false;
  }
  for (let i = 0; i < prev.tabs.length; i++) {
    const a = prev.tabs[i];
    const b = next.tabs[i];
    if (a.id !== b.id || a.title !== b.title || a.shortCode !== b.shortCode) {
      return false;
    }
  }
  return true;
});
