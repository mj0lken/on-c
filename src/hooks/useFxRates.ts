import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ExchangeRatesState,
  fetchLiveExchangeRates,
  getInitialRates,
  isAutoSyncDue,
  isWithinMinInterval,
} from '../engine/currencies';
import type { UpdateCheckResult } from './useAppUpdater';

const MIN_MANUAL_FX_SYNC_MS = 400;
const FX_RESULT_DISPLAY_MS = 6_000;
const FX_AUTO_POLL_INTERVAL_MS = 60 * 60 * 1000;

export interface UseFxRatesOptions {
  persistSession: boolean;
  onNotify: (message: string) => void;
}

export interface FxRatesHookState {
  fxState: ExchangeRatesState;
  isRefreshingFx: boolean;
  fxSyncResult: UpdateCheckResult;
  fxCheckedAt: number | null;
  refreshManualRates: () => void;
}

export function useFxRates({ persistSession, onNotify }: UseFxRatesOptions): FxRatesHookState {
  const [fxState, setFxState] = useState<ExchangeRatesState>(() =>
    getInitialRates(persistSession)
  );
  const [isRefreshingFx, setIsRefreshingFx] = useState(false);
  const [fxSyncResult, setFxSyncResult] = useState<UpdateCheckResult>('idle');
  const [fxCheckedAt, setFxCheckedAt] = useState<number | null>(() => {
    if (!fxState.updatedAt) return null;
    const parsed = Date.parse(fxState.updatedAt);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  });

  const fxStateRef = useRef(fxState);
  fxStateRef.current = fxState;
  const isRefreshingFxRef = useRef(false);
  const fxResultTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (fxResultTimerRef.current !== null) {
        window.clearTimeout(fxResultTimerRef.current);
        fxResultTimerRef.current = null;
      }
    };
  }, []);

  const setTransientFxResult = useCallback((result: UpdateCheckResult) => {
    setFxSyncResult(result);
    if (fxResultTimerRef.current !== null) {
      window.clearTimeout(fxResultTimerRef.current);
      fxResultTimerRef.current = null;
    }
    if (result !== 'idle' && typeof window !== 'undefined') {
      fxResultTimerRef.current = window.setTimeout(() => {
        setFxSyncResult('idle');
        fxResultTimerRef.current = null;
      }, FX_RESULT_DISPLAY_MS);
    }
  }, []);

  const refreshRates = useCallback(
    async (notifyUser = false) => {
      if (isRefreshingFxRef.current) return;
      const current = fxStateRef.current;
      if (!notifyUser && !isAutoSyncDue(current)) return;

      isRefreshingFxRef.current = true;
      setIsRefreshingFx(true);
      if (notifyUser) {
        setTransientFxResult('idle');
      }

      const startedAt = Date.now();
      const waitMinManualFloor = async () => {
        if (!notifyUser) return;
        const elapsed = Date.now() - startedAt;
        if (elapsed < MIN_MANUAL_FX_SYNC_MS) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, MIN_MANUAL_FX_SYNC_MS - elapsed);
          });
        }
      };

      try {
        // Manual sync: don't hit the providers more than once per 12h — rates only change daily.
        if (notifyUser && isWithinMinInterval(current)) {
          await waitMinManualFloor();
          setFxCheckedAt(Date.now());
          setTransientFxResult('up-to-date');
          onNotify('FX rates are up to date');
          return;
        }

        const updated = await fetchLiveExchangeRates(persistSession);
        await waitMinManualFloor();
        if (updated) {
          setFxState(updated);
          setFxCheckedAt(Date.now());
          if (notifyUser) {
            setTransientFxResult('up-to-date');
            onNotify('FX rates are up to date');
          }
        } else if (notifyUser) {
          setTransientFxResult('error');
          onNotify(
            current.updatedAt ? 'Offline — using cached FX rates' : 'Could not sync FX rates'
          );
        }
      } finally {
        isRefreshingFxRef.current = false;
        setIsRefreshingFx(false);
      }
    },
    [onNotify, persistSession, setTransientFxResult]
  );

  // Auto-sync on load, then check hourly (cheap local check; only fetches when due).
  useEffect(() => {
    void refreshRates(false);
    const timer = window.setInterval(() => void refreshRates(false), FX_AUTO_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [refreshRates]);

  const refreshManualRates = useCallback(() => {
    void refreshRates(true);
  }, [refreshRates]);

  return {
    fxState,
    isRefreshingFx,
    fxSyncResult,
    fxCheckedAt,
    refreshManualRates,
  };
}
