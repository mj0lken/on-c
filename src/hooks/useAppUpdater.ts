import { useCallback, useEffect, useRef, useState } from 'react';
import type { Update } from '@tauri-apps/plugin-updater';

const INITIAL_CHECK_DELAY_MS = 1_600;
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const DUE_POLL_INTERVAL_MS = 30 * 60 * 1_000;
const CHECK_TIMEOUT_MS = 15_000;
const INSTALL_TIMEOUT_MS = 120_000;
const MIN_MANUAL_CHECK_MS = 400;
const CHECK_RESULT_DISPLAY_MS = 6_000;
const LAST_CHECK_STORAGE_KEY = 'onc-last-update-check-v1';
const RELEASES_BASE_URL = 'https://github.com/mj0lken/on-c/releases';

export type UpdateCheckResult = 'idle' | 'up-to-date' | 'error';

export interface UseAppUpdaterOptions {
  isTauri: boolean;
  isSettingsOpen?: boolean;
  onNotify: (message: string) => void;
}

export interface AppUpdaterState {
  currentVersion: string;
  availableVersion: string | null;
  isChecking: boolean;
  isInstalling: boolean;
  lastCheckResult: UpdateCheckResult;
  lastCheckedAt: number | null;
  canCheckForUpdates: boolean;
  checkForUpdates: () => Promise<void>;
  installUpdate: () => Promise<void>;
  openReleasePage: (version?: string | null) => Promise<void>;
}

export function resolveInitialAppVersion(): string {
  const raw = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
  const cleaned = raw.trim().replace(/^v/i, '');
  return cleaned || '1.0.0';
}

export function normalizeMockUpdateVersion(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^v/i, '');
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(trimmed) ? trimmed : null;
}

export function buildReleasePageUrl(version?: string | null): string {
  const cleaned = normalizeMockUpdateVersion(version ?? null);
  return cleaned ? `${RELEASES_BASE_URL}/tag/v${cleaned}` : `${RELEASES_BASE_URL}/latest`;
}

export function formatCheckedAgo(checkedAt: number | null, now = Date.now()): string | null {
  if (checkedAt === null || !Number.isFinite(checkedAt) || checkedAt <= 0) return null;
  const diffMs = Math.max(0, now - checkedAt);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  return `${days}d ago`;
}

function loadPersistedLastCheckedAt(): number | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_CHECK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function persistLastCheckedAt(ts: number): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_CHECK_STORAGE_KEY, String(ts));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function useAppUpdater({
  isTauri,
  isSettingsOpen = false,
  onNotify,
}: UseAppUpdaterOptions): AppUpdaterState {
  const [currentVersion, setCurrentVersion] = useState<string>(resolveInitialAppVersion);
  const [availableVersion, setAvailableVersion] = useState<string | null>(() => {
    if (!isTauri && import.meta.env.DEV && typeof window !== 'undefined') {
      return normalizeMockUpdateVersion(
        new URLSearchParams(window.location.search).get('mockUpdate')
      );
    }
    return null;
  });
  const [isChecking, setIsChecking] = useState(false);
  const [isInstalling, setIsInstalling] = useState(false);
  const [lastCheckResult, setLastCheckResult] = useState<UpdateCheckResult>('idle');
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(loadPersistedLastCheckedAt);

  const updateRef = useRef<Update | null>(null);
  const isCheckingRef = useRef(false);
  const isInstallingRef = useRef(false);
  const mountedRef = useRef(true);
  const checkResultTimerRef = useRef<number | null>(null);
  const lastCheckAtRef = useRef<number>(lastCheckedAt ?? 0);
  const currentVersionRef = useRef<string>(currentVersion);
  const wasSettingsOpenRef = useRef<boolean>(false);

  currentVersionRef.current = currentVersion;

  const canCheckForUpdates = isTauri || Boolean(import.meta.env.DEV);

  const setTransientCheckResult = useCallback((result: UpdateCheckResult) => {
    setLastCheckResult(result);
    if (checkResultTimerRef.current) {
      window.clearTimeout(checkResultTimerRef.current);
      checkResultTimerRef.current = null;
    }
    if (result !== 'idle' && typeof window !== 'undefined') {
      checkResultTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setLastCheckResult('idle');
        }
      }, CHECK_RESULT_DISPLAY_MS);
    }
  }, []);

  const openReleasePage = useCallback(
    async (version?: string | null) => {
      const cleaned = normalizeMockUpdateVersion(version ?? null);
      if (isTauri) {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('open_release_page', { version: cleaned });
          return;
        } catch {
          // Fall through to browser open if invoke fails outside Tauri
        }
      }
      if (typeof window !== 'undefined') {
        window.open(buildReleasePageUrl(cleaned), '_blank', 'noopener,noreferrer');
      }
    },
    [isTauri]
  );

  const runUpdateCheck = useCallback(
    async (manual: boolean, showIndicator = manual) => {
      if (isCheckingRef.current || isInstallingRef.current) return;
      if (!isTauri && !(manual && import.meta.env.DEV)) return;

      isCheckingRef.current = true;
      if (showIndicator) {
        setIsChecking(true);
        if (manual) {
          setTransientCheckResult('idle');
        }
      }

      const startedAt = Date.now();
      const waitMinManualFloor = async () => {
        if (!manual) return;
        const elapsed = Date.now() - startedAt;
        if (elapsed < MIN_MANUAL_CHECK_MS) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, MIN_MANUAL_CHECK_MS - elapsed);
          });
        }
      };

      try {
        if (!isTauri && import.meta.env.DEV) {
          await waitMinManualFloor();
          if (!mountedRef.current) return;
          const nowTs = Date.now();
          lastCheckAtRef.current = nowTs;
          setLastCheckedAt(nowTs);
          persistLastCheckedAt(nowTs);
          const mockNext =
            typeof window !== 'undefined'
              ? normalizeMockUpdateVersion(
                  new URLSearchParams(window.location.search).get('mockCheckUpdate')
                )
              : null;
          if (mockNext && mockNext !== currentVersionRef.current) {
            setAvailableVersion(mockNext);
            onNotify(`Update v${mockNext} available`);
          } else {
            setTransientCheckResult('up-to-date');
            onNotify(`on/c v${currentVersionRef.current} is up to date`);
          }
          return;
        }

        const { check } = await import('@tauri-apps/plugin-updater');
        const update = await check({ timeout: CHECK_TIMEOUT_MS });
        const checkedAt = Date.now();
        lastCheckAtRef.current = checkedAt;
        persistLastCheckedAt(checkedAt);
        await waitMinManualFloor();

        if (!mountedRef.current) {
          if (update) await update.close().catch(() => {});
          return;
        }

        setLastCheckedAt(checkedAt);

        if (update) {
          const previous = updateRef.current;
          if (previous && previous !== update) {
            await previous.close().catch(() => {});
          }
          updateRef.current = update;
          setAvailableVersion(update.version);
          if (manual) {
            onNotify(`Update v${update.version} available`);
          }
        } else {
          setAvailableVersion(null);
          if (manual) {
            setTransientCheckResult('up-to-date');
            onNotify(`on/c v${currentVersionRef.current} is up to date`);
          }
        }
      } catch {
        await waitMinManualFloor();
        if (mountedRef.current && (manual || showIndicator)) {
          setTransientCheckResult('error');
          if (manual) {
            onNotify('Could not check for updates');
          }
        }
      } finally {
        isCheckingRef.current = false;
        if (showIndicator && mountedRef.current) {
          setIsChecking(false);
        }
      }
    },
    [isTauri, onNotify, setTransientCheckResult]
  );

  const checkForUpdates = useCallback(async () => {
    await runUpdateCheck(true, true);
  }, [runUpdateCheck]);

  // Check every time Settings is opened (on Tauri desktop)
  useEffect(() => {
    const justOpened = isSettingsOpen && !wasSettingsOpenRef.current;
    wasSettingsOpenRef.current = isSettingsOpen;
    if (justOpened && isTauri) {
      void runUpdateCheck(false, true);
    }
  }, [isSettingsOpen, isTauri, runUpdateCheck]);

  useEffect(() => {
    mountedRef.current = true;
    if (!isTauri) {
      return () => {
        mountedRef.current = false;
        if (checkResultTimerRef.current) {
          window.clearTimeout(checkResultTimerRef.current);
        }
      };
    }

    void import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then((ver) => {
        if (mountedRef.current && ver) {
          setCurrentVersion(ver.trim().replace(/^v/i, ''));
        }
      })
      .catch(() => {
        // Keep compile-time fallback version if unavailable.
      });

    const initialTimer = window.setTimeout(() => {
      void runUpdateCheck(false, false);
    }, INITIAL_CHECK_DELAY_MS);

    // A failed check never stamps lastCheckAtRef, so it stays due and the next trigger retries.
    const checkIfDue = () => {
      if (Date.now() - lastCheckAtRef.current >= UPDATE_CHECK_INTERVAL_MS) {
        void runUpdateCheck(false, false);
      }
    };
    const intervalTimer = window.setInterval(checkIfDue, DUE_POLL_INTERVAL_MS);

    const handleOnline = checkIfDue;
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return;
      checkIfDue();
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
      if (checkResultTimerRef.current) {
        window.clearTimeout(checkResultTimerRef.current);
      }
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      const pending = updateRef.current;
      updateRef.current = null;
      if (pending) {
        void pending.close().catch(() => {});
      }
    };
  }, [isTauri, runUpdateCheck]);

  const installUpdate = useCallback(async () => {
    if (isInstallingRef.current || !availableVersion) return;

    if (!isTauri && import.meta.env.DEV) {
      isInstallingRef.current = true;
      setIsInstalling(true);
      onNotify(`Updating to v${availableVersion}…`);
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 1_600);
      });
      if (!mountedRef.current) return;
      isInstallingRef.current = false;
      setIsInstalling(false);
      setCurrentVersion(availableVersion);
      setAvailableVersion(null);
      setTransientCheckResult('up-to-date');
      onNotify(`Updated to v${availableVersion}`);
      return;
    }

    isInstallingRef.current = true;
    setIsInstalling(true);
    onNotify(`Updating to v${availableVersion}…`);

    try {
      let currentUpdate = updateRef.current;
      if (!currentUpdate) {
        const { check } = await import('@tauri-apps/plugin-updater');
        currentUpdate = await check({ timeout: CHECK_TIMEOUT_MS });
        updateRef.current = currentUpdate;
      }

      if (!currentUpdate) {
        isInstallingRef.current = false;
        setIsInstalling(false);
        setAvailableVersion(null);
        setTransientCheckResult('up-to-date');
        onNotify('Already up to date');
        return;
      }

      await currentUpdate.downloadAndInstall(undefined, {
        timeout: INSTALL_TIMEOUT_MS,
      });

      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch {
      if (mountedRef.current) {
        isInstallingRef.current = false;
        setIsInstalling(false);
      }
      onNotify('Auto-update unavailable here — opening release page');
      await openReleasePage(availableVersion);
    }
  }, [availableVersion, isTauri, onNotify, openReleasePage, setTransientCheckResult]);

  return {
    currentVersion,
    availableVersion,
    isChecking,
    isInstalling,
    lastCheckResult,
    lastCheckedAt,
    canCheckForUpdates,
    checkForUpdates,
    installUpdate,
    openReleasePage,
  };
}
