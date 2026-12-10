import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AngleUnit,
  ArchivedTab,
  ArchiveRetentionDays,
  CalculatorSettings,
  FontSizeOption,
  ThemePreference,
  ThousandsSeparator,
} from '../types';
import type { ExchangeRatesState } from '../engine/currencies';
import { CurrencyBrowser } from './CurrencyBrowser';
import { getArchiveStatusInfo } from '../engine/archive';
import { formatCheckedAgo, type UpdateCheckResult } from '../hooks/useAppUpdater';

interface SettingsBackProps {
  isVisible?: boolean;
  settings: CalculatorSettings;
  fxState: ExchangeRatesState;
  isRefreshingFx: boolean;
  fxSyncResult?: UpdateCheckResult;
  fxCheckedAt?: number | null;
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
  backButtonRef?: React.Ref<HTMLButtonElement>;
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

interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  ariaLabel?: string;
  tip?: string;
  tourTarget?: string;
}

interface SegmentedRadioGroupProps<T extends string | number> {
  ariaLabel: string;
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  compact?: boolean;
  groupTourTarget?: string;
}

function SegmentedRadioGroup<T extends string | number>({
  ariaLabel,
  value,
  options,
  onChange,
  compact = false,
  groupTourTarget,
}: SegmentedRadioGroupProps<T>) {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const isNext = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    const isPrev = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    if (!isNext && !isPrev) return;
    const radios = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')
    );
    const idx = radios.indexOf(document.activeElement as HTMLButtonElement);
    if (idx < 0 || radios.length === 0) return;
    e.preventDefault();
    const nextIdx = (idx + (isNext ? 1 : -1) + radios.length) % radios.length;
    const target = radios[nextIdx];
    target?.focus({ preventScroll: true });
    target?.click();
  };

  return (
    <div
      className="segmented-control"
      data-tour-target={groupTourTarget}
      role="radiogroup"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
    >
      {options.map((opt) => {
        const isActive = value === opt.value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            tabIndex={isActive ? 0 : -1}
            data-tour-target={opt.tourTarget}
            aria-checked={isActive}
            aria-label={opt.ariaLabel}
            data-px-tip={opt.tip}
            className={[
              'seg-btn',
              compact ? 'seg-btn-compact' : '',
              opt.tip ? 'seg-btn-has-tip' : '',
              isActive ? 'is-active' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

const FONT_SIZE_OPTIONS: ReadonlyArray<SegmentedOption<FontSizeOption>> = [
  { value: 'sm', label: 'S', ariaLabel: 'S (12.5px)', tip: '12.5px' },
  { value: 'md', label: 'M', ariaLabel: 'M (14px)', tip: '14px' },
  { value: 'lg', label: 'L', ariaLabel: 'L (16px)', tip: '16px' },
];

const PRECISION_OPTIONS: ReadonlyArray<SegmentedOption<number>> = [0, 2, 4, 6, 8].map((p) => ({
  value: p,
  label: String(p),
}));

const ANGLE_OPTIONS: ReadonlyArray<SegmentedOption<AngleUnit>> = [
  { value: 'deg', label: 'Deg (°)' },
  { value: 'rad', label: 'Rad' },
];

const GROUPING_OPTIONS: ReadonlyArray<SegmentedOption<ThousandsSeparator>> = [
  { value: 'space', label: '10 000' },
  { value: 'comma', label: '10,000' },
  { value: 'none', label: '10000' },
];

const RETENTION_OPTIONS: ReadonlyArray<SegmentedOption<ArchiveRetentionDays>> = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
];

const MENU_BAR_OPTIONS: ReadonlyArray<SegmentedOption<'on' | 'off'>> = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
];

const SettingsBackInner: React.FC<SettingsBackProps> = ({
  isVisible = true,
  settings,
  fxState,
  isRefreshingFx,
  fxSyncResult = 'idle',
  fxCheckedAt = null,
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
  backButtonRef,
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

  const effectiveFxCheckedAt = useMemo(() => {
    if (fxCheckedAt !== null) return fxCheckedAt;
    if (!fxState.updatedAt) return null;
    const parsed = Date.parse(fxState.updatedAt);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [fxCheckedAt, fxState.updatedAt]);

  useEffect(() => {
    return subscribeSettingsClockTick({
      isVisible,
      lastCheckedAt: lastCheckedAt ?? effectiveFxCheckedAt,
      onTick: setNowTick,
    });
  }, [isVisible, lastCheckedAt, effectiveFxCheckedAt]);

  const checkedAgoText = formatCheckedAgo(lastCheckedAt, nowTick);
  const fxCheckedAgoText = formatCheckedAgo(effectiveFxCheckedAt, nowTick);

  const isThinFont = settings.fontWeight === 'light';
  const isFlatFont = settings.fontDepth === false;
  const isMenuBarIconVisible = settings.showMenuBarIcon !== false;
  const isA11yMode = Boolean(settings.accessibilityMode);

  const themeOptions = useMemo<ReadonlyArray<SegmentedOption<ThemePreference>>>(
    () => [
      { value: 'light', label: 'Light', tourTarget: 'settings-theme-light' },
      { value: 'dark', label: 'Dark', tourTarget: 'settings-theme-dark' },
      {
        value: 'system',
        label: `Auto (${osIsDark ? 'Dark' : 'Light'})`,
        tourTarget: 'settings-theme-system',
      },
    ],
    [osIsDark]
  );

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
            ref={backButtonRef}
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
          <div className="setting-inline-controls theme-controls-group">
            <SegmentedRadioGroup
              ariaLabel="Appearance theme"
              groupTourTarget="settings-theme-group"
              value={settings.theme}
              options={themeOptions}
              onChange={(theme) => onUpdateSettings({ theme })}
            />
            <button
              type="button"
              aria-pressed={isA11yMode}
              aria-label="AA — Accessibility mode (WCAG AA contrast and larger targets)"
              data-px-tip="WCAG AA mode"
              data-tour-target="settings-a11y-toggle"
              className="font-toggle-btn seg-btn-has-tip seg-btn-tip-end seg-btn-tip-below"
              onClick={() => onUpdateSettings({ accessibilityMode: !isA11yMode })}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="6.3" stroke="currentColor" strokeWidth="1.35" />
                <circle cx="8" cy="4.8" r="1.05" fill="currentColor" />
                <path
                  d="M4.8 7.2h6.4M8 7.2v2.4m0 0-1.5 2.4M8 9.6l1.5 2.4"
                  stroke="currentColor"
                  strokeWidth="1.25"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>AA</span>
            </button>
          </div>
        </section>

        {/* 2. Decimal Precision */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Decimals</span>
            <span className="setting-desc">Max decimal places</span>
          </div>
          <SegmentedRadioGroup
            ariaLabel="Decimal precision"
            compact
            value={settings.precision}
            options={PRECISION_OPTIONS}
            onChange={(precision) => onUpdateSettings({ precision })}
          />
        </section>

        {/* 3. Default Currency & FX */}
        <section className="setting-row">
          <div className="setting-info">
            <label htmlFor="currency-browser" className="setting-label">
              Currency
            </label>
            <span className="setting-desc fx-setting-desc">
              Default output ·{' '}
              {isRefreshingFx
                ? 'Syncing FX rates…'
                : fxSyncResult === 'error'
                  ? `Couldn’t reach server${fxCheckedAgoText ? ` · checked ${fxCheckedAgoText}` : ''}`
                  : fxState.source === 'live'
                    ? `Live FX${fxCheckedAgoText ? ` · checked ${fxCheckedAgoText}` : ''}`
                    : fxState.source === 'cached'
                      ? `Cached FX${fxCheckedAgoText ? ` · checked ${fxCheckedAgoText}` : ''}`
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
              className={`secondary-btn fx-sync-btn ${isRefreshingFx ? 'is-checking' : ''}`}
              onClick={onRefreshRates}
              disabled={isRefreshingFx}
              title="Refresh live exchange rates"
              aria-label={isRefreshingFx ? 'Syncing exchange rates' : 'Sync live exchange rates'}
            >
              {isRefreshingFx ? 'Syncing…' : 'Sync'}
            </button>
          </div>
        </section>

        {/* 4. Angles */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Angles</span>
            <span className="setting-desc">Default trig unit</span>
          </div>
          <SegmentedRadioGroup
            ariaLabel="Angle unit"
            value={settings.angleUnit}
            options={ANGLE_OPTIONS}
            onChange={(angleUnit) => onUpdateSettings({ angleUnit })}
          />
        </section>

        {/* 5. Thousands Grouping */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Grouping</span>
            <span className="setting-desc">Thousands separator</span>
          </div>
          <SegmentedRadioGroup
            ariaLabel="Thousands separator"
            compact
            value={settings.thousandsSeparator}
            options={GROUPING_OPTIONS}
            onChange={(thousandsSeparator) => onUpdateSettings({ thousandsSeparator })}
          />
        </section>

        {/* 6. Font (Size + optional Thin / Flat toggles; Thick + Smooth by default) */}
        <section className="setting-row">
          <div className="setting-info">
            <span className="setting-label">Font</span>
            <span className="setting-desc">IBM Plex Mono</span>
          </div>
          <div className="setting-inline-controls font-controls-group">
            <SegmentedRadioGroup
              ariaLabel="Editor text size"
              compact
              value={settings.fontSize}
              options={FONT_SIZE_OPTIONS}
              onChange={(fontSize) => onUpdateSettings({ fontSize })}
            />

            <button
              type="button"
              aria-pressed={isThinFont}
              aria-label="Thin font weight (400)"
              data-px-tip="Weight 400"
              className="font-toggle-btn seg-btn-has-tip"
              onClick={() => onUpdateSettings({ fontWeight: isThinFont ? 'thick' : 'light' })}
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
          <SegmentedRadioGroup
            ariaLabel="Archive auto-delete retention"
            compact
            value={settings.archiveRetentionDays}
            options={RETENTION_OPTIONS}
            onChange={(archiveRetentionDays) => onUpdateSettings({ archiveRetentionDays })}
          />
        </section>

        {/* 8. Menu Bar Icon (Desktop / Tauri only) */}
        {isTauri && (
          <section className="setting-row">
            <div className="setting-info">
              <span className="setting-label">Menu Bar</span>
              <span className="setting-desc">Show icon to open on/c</span>
            </div>
            <SegmentedRadioGroup
              ariaLabel="Show menu bar icon"
              compact
              value={isMenuBarIconVisible ? 'on' : 'off'}
              options={MENU_BAR_OPTIONS}
              onChange={(next) => onUpdateSettings({ showMenuBarIcon: next === 'on' })}
            />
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
                aria-label={
                  isCheckingUpdate ? 'Checking for updates' : `v${appVersion} — Check for update`
                }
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
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {toastMessage ?? ''}
        </div>
        {toastMessage ? (
          <span className="status-toast" aria-hidden="true">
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
    prev.fxSyncResult === next.fxSyncResult &&
    prev.fxCheckedAt === next.fxCheckedAt &&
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
    prev.onFlipBack === next.onFlipBack &&
    prev.backButtonRef === next.backButtonRef
  );
});
