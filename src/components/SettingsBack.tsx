import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AngleUnit,
  ArchivedTab,
  ArchiveRetentionDays,
  CalculatorSettings,
  FontSizeOption,
  ThemePreference,
  ThousandsSeparator,
} from '../types';
import { ExchangeRatesState } from '../engine/currencies';
import { CurrencyBrowser } from './CurrencyBrowser';
import { getArchiveStatusInfo } from '../engine/archive';
import { formatCheckedAgo, UpdateCheckResult } from '../hooks/useAppUpdater';

interface SettingsBackProps {
  isVisible?: boolean;
  settings: CalculatorSettings;
  fxState: ExchangeRatesState;
  isRefreshingFx: boolean;
  archivedTabs: ArchivedTab[];
  appVersion: string;
  isTauri?: boolean;
  updateAvailableVersion?: string | null;
  isCheckingUpdate?: boolean;
  isInstallingUpdate?: boolean;
  lastCheckResult?: UpdateCheckResult;
  lastCheckedAt?: number | null;
  canCheckForUpdates?: boolean;
  toastMessage?: string | null;
  onCheckForUpdates?: () => void;
  onInstallUpdate?: () => void;
  onOpenReleasePage?: () => void;
  onUpdateSettings: (patch: Partial<CalculatorSettings>) => void;
  onRefreshRates: () => void;
  onRestoreArchivedTab: (archiveId: string) => void;
  onDeleteArchivedTab: (archiveId: string) => void;
  onFlipBack: () => void;
}


export interface SettingsClockTickOptions {
  isVisible: boolean;
  lastCheckedAt: number | null;
  onTick: (now: number) => void;
  doc?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
  setIntervalFn?: (cb: () => void, ms: number) => number;
  clearIntervalFn?: (id: number) => void;
  nowFn?: () => number;
}

/**
 * Runs the 60-second `nowTick` interval only when Settings is visible, a last-checked
 * timestamp exists, and the document is visible. Refreshes immediately on open or
 * when returning to `visibilityState === 'visible'`.
 */
export function subscribeSettingsClockTick({
  isVisible,
  lastCheckedAt,
  onTick,
  doc = typeof document !== 'undefined' ? document : undefined,
  setIntervalFn = (cb, ms) => window.setInterval(cb, ms),
  clearIntervalFn = (id) => window.clearInterval(id),
  nowFn = () => Date.now(),
}: SettingsClockTickOptions): () => void {
  if (!isVisible || !lastCheckedAt || !doc) {
    return () => {};
  }

  let intervalId: number | null = null;

  const stop = () => {
    if (intervalId !== null) {
      clearIntervalFn(intervalId);
      intervalId = null;
    }
  };

  const sync = () => {
    if (doc.visibilityState === 'visible') {
      onTick(nowFn());
      if (intervalId === null) {
        intervalId = setIntervalFn(() => onTick(nowFn()), 60_000);
      }
    } else {
      stop();
    }
  };

  sync();
  doc.addEventListener('visibilitychange', sync);

  return () => {
    doc.removeEventListener('visibilitychange', sync);
    stop();
  };
}

const FONT_SIZE_OPTIONS: Array<{ value: FontSizeOption; label: string; px: string }> = [
  { value: 'sm', label: 'S', px: '12.5px' },
  { value: 'md', label: 'M', px: '14px' },
  { value: 'lg', label: 'L', px: '16px' },
];

const SettingsBackInner: React.FC<SettingsBackProps> = ({
  isVisible = true,
  settings,
  fxState,
  isRefreshingFx,
  archivedTabs,
  appVersion,
  isTauri = false,
  updateAvailableVersion = null,
  isCheckingUpdate = false,
  isInstallingUpdate = false,
  lastCheckResult = 'idle',
  lastCheckedAt = null,
  canCheckForUpdates = false,
  toastMessage = null,
  onCheckForUpdates,
  onInstallUpdate,
  onOpenReleasePage,
  onUpdateSettings,
  onRefreshRates,
  onRestoreArchivedTab,
  onDeleteArchivedTab,
  onFlipBack,
}) => {
  const [osIsDark, setOsIsDark] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false
  );
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setOsIsDark(e.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, []);

  useEffect(() => {
    return subscribeSettingsClockTick({
      isVisible,
      lastCheckedAt,
      onTick: setNowTick,
    });
  }, [isVisible, lastCheckedAt]);

  const checkedAgoText = formatCheckedAgo(lastCheckedAt, nowTick);

  const precisionChoices = [0, 2, 4, 6, 8];
  const retentionChoices: Array<{ value: ArchiveRetentionDays; label: string }> = [
    { value: 7, label: '7 days' },
    { value: 30, label: '30 days' },
    { value: 90, label: '90 days' },
  ];

  const isThinFont = settings.fontWeight === 'light';
  const isFlatFont = settings.fontDepth === false;
  const isMenuBarIconVisible = settings.showMenuBarIcon !== false;

  const handleCurrencyChange = useCallback(
    (code: string) => onUpdateSettings({ defaultCurrency: code }),
    [onUpdateSettings]
  );

  const activeArchives = useMemo(
    () =>
      !isVisible
        ? []
        : archivedTabs
            .map((entry) => ({
              entry,
              status: getArchiveStatusInfo(entry, settings.archiveRetentionDays),
            }))
            .filter(({ status }) => !status.isExpired),
    [isVisible, archivedTabs, settings.archiveRetentionDays]
  );

  return (
    <div className="settings-back-panel">
      <header className="titlebar-row settings-titlebar" data-tauri-drag-region>
        <div className="titlebar-left" data-tauri-drag-region />
        <span className="onc-wordmark" data-tauri-drag-region>
          on/c
        </span>
        <div className="titlebar-right">
          <button
            type="button"
            className="flip-back-btn"
            data-tour-target="settings-back"
            onClick={onFlipBack}
            title="Rotate 180° back to calculator (Esc)"
          >
            ← Back
          </button>
        </div>
      </header>

      <div className="settings-body">
        {/* 1. Theme */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Theme</span>
            <span className="setting-desc">Light red accent or Numi dark</span>
          </div>
          <div
            className="segmented-control"
            data-tour-target="settings-theme-group"
            role="radiogroup"
            aria-label="Appearance theme"
          >
            {(
              [
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'system', label: `Auto (${osIsDark ? 'Dark' : 'Light'})` },
              ] as Array<{ value: ThemePreference; label: string }>
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                data-tour-target={`settings-theme-${opt.value}`}
                aria-checked={settings.theme === opt.value}
                className={`seg-btn ${settings.theme === opt.value ? 'is-active' : ''}`}
                onClick={() => onUpdateSettings({ theme: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* 2. Decimal Precision */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Decimals</span>
            <span className="setting-desc">Max decimal places</span>
          </div>
          <div className="segmented-control" role="radiogroup" aria-label="Decimal precision">
            {precisionChoices.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={settings.precision === p}
                className={`seg-btn seg-btn-compact ${settings.precision === p ? 'is-active' : ''}`}
                onClick={() => onUpdateSettings({ precision: p })}
              >
                {p}
              </button>
            ))}
          </div>
        </section>

        {/* 3. Default Currency & FX */}
        <section className="setting-row">
          <div className="setting-info">
            <label htmlFor="currency-browser" className="setting-label">
              Currency
            </label>
            <span className="setting-desc">
              Default output ·{' '}
              {fxState.source === 'live'
                ? 'Live FX active'
                : fxState.source === 'cached'
                  ? 'Cached FX rates'
                  : 'Offline FX rates'}
            </span>
          </div>
          <div className="setting-inline-controls">
            <CurrencyBrowser
              id="currency-browser"
              value={settings.defaultCurrency}
              onChange={handleCurrencyChange}
            />
            <button
              type="button"
              className="secondary-btn"
              onClick={onRefreshRates}
              disabled={isRefreshingFx}
              title="Refresh live exchange rates"
            >
              {isRefreshingFx ? '…' : 'Sync'}
            </button>
          </div>
        </section>

        {/* 4. Angles */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Angles</span>
            <span className="setting-desc">Default trig unit</span>
          </div>
          <div className="segmented-control" role="radiogroup" aria-label="Angle unit">
            {(
              [
                { value: 'deg', label: 'Deg (°)' },
                { value: 'rad', label: 'Rad' },
              ] as Array<{ value: AngleUnit; label: string }>
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={settings.angleUnit === opt.value}
                className={`seg-btn ${settings.angleUnit === opt.value ? 'is-active' : ''}`}
                onClick={() => onUpdateSettings({ angleUnit: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* 5. Thousands Grouping */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Grouping</span>
            <span className="setting-desc">Thousands separator</span>
          </div>
          <div className="segmented-control" role="radiogroup" aria-label="Thousands separator">
            {(
              [
                { value: 'space', label: '10 000' },
                { value: 'comma', label: '10,000' },
                { value: 'none', label: '10000' },
              ] as Array<{ value: ThousandsSeparator; label: string }>
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={settings.thousandsSeparator === opt.value}
                className={`seg-btn seg-btn-compact ${
                  settings.thousandsSeparator === opt.value ? 'is-active' : ''
                }`}
                onClick={() => onUpdateSettings({ thousandsSeparator: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* 6. Font (Size + optional Thin / Flat toggles; Thick + Smooth by default) */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Font</span>
            <span className="setting-desc">IBM Plex Mono</span>
          </div>
          <div className="setting-inline-controls font-controls-group">
            <div className="segmented-control" role="radiogroup" aria-label="Editor text size">
              {FONT_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={settings.fontSize === opt.value}
                  aria-label={`${opt.label} (${opt.px})`}
                  data-px-tip={opt.px}
                  className={`seg-btn seg-btn-compact seg-btn-has-tip ${
                    settings.fontSize === opt.value ? 'is-active' : ''
                  }`}
                  onClick={() => onUpdateSettings({ fontSize: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              aria-pressed={isThinFont}
              aria-label="Thin font weight (400)"
              data-px-tip="Weight 400"
              className="font-toggle-btn seg-btn-has-tip"
              onClick={() =>
                onUpdateSettings({ fontWeight: isThinFont ? 'thick' : 'light' })
              }
            >
              Thin
            </button>
            <button
              type="button"
              aria-pressed={isFlatFont}
              aria-label="Flat font rendering (no depth or smoothing)"
              data-px-tip="No depth/smoothing"
              className="font-toggle-btn seg-btn-has-tip seg-btn-tip-end"
              onClick={() => onUpdateSettings({ fontDepth: isFlatFont })}
            >
              Flat
            </button>
          </div>
        </section>

        {/* 7. Archive Auto-Delete Retention */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Auto-Delete</span>
            <span className="setting-desc">Closed tab retention</span>
          </div>
          <div
            className="segmented-control"
            role="radiogroup"
            aria-label="Archive auto-delete retention"
          >
            {retentionChoices.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={settings.archiveRetentionDays === opt.value}
                className={`seg-btn seg-btn-compact ${
                  settings.archiveRetentionDays === opt.value ? 'is-active' : ''
                }`}
                onClick={() => onUpdateSettings({ archiveRetentionDays: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        {/* 8. Menu Bar Icon (Desktop / Tauri only) */}
        {isTauri && (
          <section className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Menu Bar</span>
              <span className="setting-desc">Show icon to open on/c</span>
            </div>
            <div className="segmented-control" role="radiogroup" aria-label="Show menu bar icon">
              <button
                type="button"
                role="radio"
                aria-checked={isMenuBarIconVisible}
                className={`seg-btn seg-btn-compact ${isMenuBarIconVisible ? 'is-active' : ''}`}
                onClick={() => onUpdateSettings({ showMenuBarIcon: true })}
              >
                On
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!isMenuBarIconVisible}
                className={`seg-btn seg-btn-compact ${!isMenuBarIconVisible ? 'is-active' : ''}`}
                onClick={() => onUpdateSettings({ showMenuBarIcon: false })}
              >
                Off
              </button>
            </div>
          </section>
        )}

        {/* 9. Version & Updates */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Version</span>
            <span className="setting-desc version-setting-desc">
              {isInstallingUpdate && updateAvailableVersion ? (
                `Installing v${updateAvailableVersion}…`
              ) : updateAvailableVersion ? (
                <>
                  <span className="version-update-avail">v{updateAvailableVersion} available</span>
                  <span> · on v{appVersion} · </span>
                  <button
                    type="button"
                    className="version-release-link"
                    onClick={onOpenReleasePage}
                  >
                    View release ↗
                  </button>
                </>
              ) : isCheckingUpdate ? (
                'Checking for updates…'
              ) : lastCheckResult === 'error' ? (
                `Couldn’t reach server${checkedAgoText ? ` · checked ${checkedAgoText}` : ''}`
              ) : isTauri || canCheckForUpdates ? (
                `Latest version${checkedAgoText ? ` · checked ${checkedAgoText}` : ''}`
              ) : (
                'Web app'
              )}
            </span>
          </div>
          <div className="setting-inline-controls">
            {updateAvailableVersion && onInstallUpdate ? (
              <button
                type="button"
                className="secondary-btn version-update-btn"
                onClick={onInstallUpdate}
                disabled={isInstallingUpdate}
              >
                {!isInstallingUpdate && (
                  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
                <span>{isInstallingUpdate ? 'Updating…' : 'Update'}</span>
              </button>
            ) : canCheckForUpdates && onCheckForUpdates ? (
              <button
                type="button"
                className={`version-pill-btn ${isCheckingUpdate ? 'is-checking' : ''}`}
                onClick={onCheckForUpdates}
                disabled={isCheckingUpdate}
                title="Check for updates"
                aria-label={isCheckingUpdate ? 'Checking for updates' : `v${appVersion} — Check for update`}
              >
                <span className="version-pill-ver">v{appVersion}</span>
                <span className="version-pill-action">
                  {isCheckingUpdate ? 'Checking…' : 'Check for update'}
                </span>
              </button>
            ) : (
              <span className="version-badge">v{appVersion}</span>
            )}
          </div>
        </section>

        {/* 9. Archived Sheets (Restorable & Deletable) */}
        <section className="archive-section" aria-label="Archived sheets">
          <div className="archive-section-header">
            <span className="setting-label">
              Archived Sheets{activeArchives.length > 0 ? ` (${activeArchives.length})` : ''}
            </span>
            <span className="setting-desc">
              Auto-deletes after {settings.archiveRetentionDays} days
            </span>
          </div>

          {activeArchives.length === 0 ? (
            <div className="archive-empty">
              Closed sheets move here for {settings.archiveRetentionDays} days before auto-deleting.
            </div>
          ) : (
            <ul className="archive-list">
              {activeArchives.map(({ entry, status }) => (
                <li key={entry.archiveId} className="archive-item">
                  <div className="archive-item-main">
                    <div className="archive-item-top">
                      <span className="archive-item-title">{entry.tab.title}</span>
                      <span className="archive-item-meta">
                        {status.nonEmptyLineCount}{' '}
                        {status.nonEmptyLineCount === 1 ? 'line' : 'lines'} ·{' '}
                        <time dateTime={status.isoRemaining}>{status.remainingText}</time>
                      </span>
                    </div>
                    <div className="archive-item-preview">{status.previewText}</div>
                  </div>
                  <div className="archive-item-actions">
                    <button
                      type="button"
                      className="archive-restore-btn"
                      onClick={() => onRestoreArchivedTab(entry.archiveId)}
                      aria-label={`Restore ${entry.tab.title}`}
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      className="archive-delete-btn"
                      onClick={() => onDeleteArchivedTab(entry.archiveId)}
                      aria-label={`Delete ${entry.tab.title} permanently`}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <footer className="calc-footer">
        {toastMessage ? (
          <span className="status-toast" role="status" aria-live="polite">
            {toastMessage}
          </span>
        ) : (
          <span className="footer-muted">⌘T new tab · ⌘W archive tab · /help reference</span>
        )}
        <span className="settings-footer-version" aria-label={`on/c version ${appVersion}`}>
          v{appVersion}
        </span>
      </footer>
    </div>
  );
};

export const SettingsBack = React.memo(SettingsBackInner, (prev, next) => {
  // While flipped away on the hidden 3D back face, skip re-renders on every sheet keystroke.
  if (!prev.isVisible && !next.isVisible) return true;
  return (
    prev.isVisible === next.isVisible &&
    prev.settings === next.settings &&
    prev.fxState === next.fxState &&
    prev.isRefreshingFx === next.isRefreshingFx &&
    prev.archivedTabs === next.archivedTabs &&
    prev.appVersion === next.appVersion &&
    prev.isTauri === next.isTauri &&
    prev.updateAvailableVersion === next.updateAvailableVersion &&
    prev.isCheckingUpdate === next.isCheckingUpdate &&
    prev.isInstallingUpdate === next.isInstallingUpdate &&
    prev.lastCheckResult === next.lastCheckResult &&
    prev.lastCheckedAt === next.lastCheckedAt &&
    prev.canCheckForUpdates === next.canCheckForUpdates &&
    prev.toastMessage === next.toastMessage &&
    prev.onCheckForUpdates === next.onCheckForUpdates &&
    prev.onInstallUpdate === next.onInstallUpdate &&
    prev.onOpenReleasePage === next.onOpenReleasePage &&
    prev.onUpdateSettings === next.onUpdateSettings &&
    prev.onRefreshRates === next.onRefreshRates &&
    prev.onRestoreArchivedTab === next.onRestoreArchivedTab &&
    prev.onDeleteArchivedTab === next.onDeleteArchivedTab &&
    prev.onFlipBack === next.onFlipBack
  );
});
