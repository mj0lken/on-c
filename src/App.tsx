import React, {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArchivedTab,
  CalculatorSettings,
  CalculatorTab,
  HelpCategoryId,
  SheetRow,
  ThemePreference,
} from './types';
import {
  ExchangeRatesState,
  fetchLiveExchangeRates,
  isAutoSyncDue,
  isWithinMinInterval,
  getInitialRates,
} from './engine/currencies';
import {
  createArchivedTab,
  isTabWorthArchiving,
  pruneExpiredArchives,
} from './engine/archive';
import {
  createFreshSheetTab,
  generateUniqueShortCode,
  resolveTabTitle,
} from './engine/tabNaming';
import {
  ACTIVE_TAB_KEY,
  ARCHIVED_TABS_KEY,
  CALC_COLOR_SCHEME_KEY,
  createStarterTabs,
  DEFAULT_SETTINGS,
  loadSavedActiveTabId,
  loadSavedArchivedTabs,
  loadSavedSettings,
  loadSavedTabs,
  markVisitorEdited,
  persistJson,
  persistString,
  resolveEffectiveScheme,
  SETTINGS_STORAGE_KEY,
  syncMetaColorScheme,
  TABS_STORAGE_KEY,
} from './engine/storage';
import { computeSheetTotalText, evaluateSheet } from './engine/evaluator';
import { TabBar } from './components/TabBar';
import { CalculatorSheet, CalculatorSheetHandle } from './components/CalculatorSheet';
import { SettingsBack } from './components/SettingsBack';
import type { HelpDialogHandle } from './components/HelpDialog';
import { SymbolToolbar, SymbolToolbarHandle } from './components/SymbolToolbar';
import { UnitsMenu, UnitsMenuHandle } from './components/UnitsMenu';
import { ExportMenu } from './components/ExportMenu';
import { useAppUpdater } from './hooks/useAppUpdater';

const HelpDialog = lazy(() =>
  import('./components/HelpDialog').then((m) => ({ default: m.HelpDialog }))
);

interface HistorySnapshot {
  rows: SheetRow[];
  nextAutoVarIndex: number;
}

export interface AppHandle {
  prepareTourSheet: (initialRows: SheetRow[], useDedicatedTab: boolean) => void;
  setTourRows: (rows: SheetRow[], typingRowId?: string | null) => void;
  setTourTypingRowId: (rowId: string | null) => void;
  openCharPickerForTour: () => void;
  setCharSearchForTour: (query: string) => void;
  closeCharPickerForTour: () => void;
  openUnitsForTour: () => void;
  setUnitsFilterForTour: (query: string, category?: string | null) => void;
  closeUnitsForTour: () => void;
  openHelpForTour: () => void;
  setHelpFilterForTour: (query: string, categories?: HelpCategoryId[]) => void;
  closeHelpForTour: () => void;
  setFlippedForTour: (flipped: boolean) => void;
  setSettingsPatchForTour: (patch: Partial<CalculatorSettings>) => void;
  setThemeFromSite: (theme: ThemePreference) => void;
  getCalcTheme: () => ThemePreference;
  focusLastRow: () => void;
}

export interface AppProps {
  embeddedInSite?: boolean;
  persistSession?: boolean;
  onUserInteract?: () => void;
  onCalcThemeChange?: (theme: ThemePreference) => void;
}

const LIVE_TOUR_TAB_ID = 'tab-live-tour';
const CHAR_WING_WIDTH = 240;
const UNITS_WING_WIDTH = 268;
const WING_GAP = 10;
const LEFT_WING_SPAN = CHAR_WING_WIDTH + WING_GAP;
const RIGHT_WING_SPAN = UNITS_WING_WIDTH + WING_GAP;
const VIEWPORT_EDGE_MARGIN = 12;

export const App = forwardRef<AppHandle, AppProps>(
  ({ embeddedInSite = false, persistSession = true, onUserInteract, onCalcThemeChange }, ref) => {
    const [settings, setSettings] = useState<CalculatorSettings>(() =>
      persistSession ? loadSavedSettings() : { ...DEFAULT_SETTINGS }
    );
    const [archivedTabs, setArchivedTabs] = useState<ArchivedTab[]>(() =>
      persistSession ? loadSavedArchivedTabs(settings.archiveRetentionDays) : []
    );
    const [tabs, setTabs] = useState<CalculatorTab[]>(() =>
      persistSession ? loadSavedTabs(archivedTabs) : createStarterTabs()
    );
    const [activeTabId, setActiveTabId] = useState<string>(() =>
      persistSession ? loadSavedActiveTabId(tabs) : (tabs[0]?.id ?? 'tab-welcome')
    );
    const [fxState, setFxState] = useState<ExchangeRatesState>(() =>
      getInitialRates(persistSession)
    );
    const [isRefreshingFx, setIsRefreshingFx] = useState(false);

    const [isFlipped, setIsFlipped] = useState(false);
    const [isHelpOpen, setIsHelpOpen] = useState(false);
    const [isTourHelpMode, setIsTourHelpMode] = useState(false);
    const [isCharOpen, setIsCharOpen] = useState(false);
    const [isUnitsOpen, setIsUnitsOpen] = useState(false);
    const [activeTrayPanel, setActiveTrayPanel] = useState<'char' | 'units'>('char');
    const [viewportWidth, setViewportWidth] = useState<number>(() =>
      typeof window !== 'undefined' ? window.innerWidth : 1200
    );
    const [cardWidth, setCardWidth] = useState<number>(490);
    const [tauriWingState, setTauriWingState] = useState<{
      appliedLeft: number;
      appliedRight: number;
      fits: boolean;
    }>({
      appliedLeft: 0,
      appliedRight: 0,
      fits: true,
    });
    const [leftWingSlot, setLeftWingSlot] = useState<HTMLDivElement | null>(null);
    const [rightWingSlot, setRightWingSlot] = useState<HTMLDivElement | null>(null);
    const [bottomTraySlot, setBottomTraySlot] = useState<HTMLDivElement | null>(null);
    const [tourTypingRowId, setTourTypingRowId] = useState<string | null>(null);
    const [toastMessage, setToastMessage] = useState<string | null>(null);
    const [osIsDark, setOsIsDark] = useState<boolean>(() =>
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
        : false
    );

    const isTauri = useMemo(
      () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window,
      []
    );
    const isMacFixedCanvas = useMemo(
      () =>
        typeof window !== 'undefined' &&
        Boolean(
          (window as unknown as { __ONC_MACOS_FIXED_CANVAS__?: boolean })
            .__ONC_MACOS_FIXED_CANVAS__
        ),
      []
    );

    const resolvedCalcTheme = useMemo(
      () => resolveEffectiveScheme(settings.theme, osIsDark),
      [settings.theme, osIsDark]
    );

    useEffect(() => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
      const mql = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = (e: MediaQueryListEvent) => setOsIsDark(e.matches);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }, []);

    const undoStacksRef = useRef<Map<string, HistorySnapshot[]>>(new Map());
    const redoStacksRef = useRef<Map<string, HistorySnapshot[]>>(new Map());
    const toastTimerRef = useRef<number | null>(null);
    const tourTargetTabIdRef = useRef<string | null>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const perspectiveRef = useRef<HTMLDivElement>(null);
    const sheetRef = useRef<CalculatorSheetHandle>(null);
    const symbolToolbarRef = useRef<SymbolToolbarHandle>(null);
    const unitsMenuRef = useRef<UnitsMenuHandle>(null);
    const helpDialogRef = useRef<HelpDialogHandle>(null);

    const showToast = useCallback((msg: string) => {
      setToastMessage(msg);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setToastMessage(null);
        toastTimerRef.current = null;
      }, 2200);
    }, []);

    useEffect(() => {
      return () => {
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = null;
        }
      };
    }, []);

    const {
      currentVersion: appVersion,
      availableVersion: updateAvailableVersion,
      isChecking: isCheckingUpdate,
      isInstalling: isInstallingUpdate,
      lastCheckResult,
      lastCheckedAt,
      canCheckForUpdates,
      checkForUpdates,
      installUpdate,
      openReleasePage,
    } = useAppUpdater({
      isTauri,
      isSettingsOpen: isFlipped,
      onNotify: showToast,
    });

    useEffect(() => {
      syncMetaColorScheme(settings.theme, isTauri, osIsDark, persistSession);
    }, [settings.theme, isTauri, osIsDark, persistSession]);

    useEffect(() => {
      if (!persistSession) return;
      const onStorage = (e: StorageEvent) => {
        if (e.key === CALC_COLOR_SCHEME_KEY && e.newValue) {
          const val = e.newValue as ThemePreference;
          if (val === 'light' || val === 'dark' || val === 'system') {
            setSettings((prev) => ({ ...prev, theme: val }));
          }
        }
      };
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    }, [persistSession]);

    const pendingTabsPersistRef = useRef<CalculatorTab[] | null>(null);
    const tabsPersistTimerRef = useRef<number | null>(null);

    const flushPendingTabsPersist = useCallback(() => {
      if (tabsPersistTimerRef.current !== null) {
        window.clearTimeout(tabsPersistTimerRef.current);
        tabsPersistTimerRef.current = null;
      }
      if (pendingTabsPersistRef.current !== null) {
        persistJson(TABS_STORAGE_KEY, pendingTabsPersistRef.current);
        pendingTabsPersistRef.current = null;
      }
    }, []);

    useEffect(() => {
      if (!persistSession) {
        pendingTabsPersistRef.current = null;
        if (tabsPersistTimerRef.current !== null) {
          window.clearTimeout(tabsPersistTimerRef.current);
          tabsPersistTimerRef.current = null;
        }
        return;
      }
      pendingTabsPersistRef.current = tabs;
      if (tabsPersistTimerRef.current !== null) {
        window.clearTimeout(tabsPersistTimerRef.current);
      }
      tabsPersistTimerRef.current = window.setTimeout(flushPendingTabsPersist, 150);
    }, [tabs, persistSession, flushPendingTabsPersist]);

    useEffect(() => {
      if (!persistSession) return;
      const onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') flushPendingTabsPersist();
      };
      window.addEventListener('pagehide', flushPendingTabsPersist);
      window.addEventListener('beforeunload', flushPendingTabsPersist);
      document.addEventListener('visibilitychange', onVisibilityChange);
      return () => {
        flushPendingTabsPersist();
        window.removeEventListener('pagehide', flushPendingTabsPersist);
        window.removeEventListener('beforeunload', flushPendingTabsPersist);
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }, [persistSession, flushPendingTabsPersist]);

    useEffect(() => {
      const openIds = new Set(tabs.map((t) => t.id));
      for (const id of undoStacksRef.current.keys()) {
        if (!openIds.has(id)) undoStacksRef.current.delete(id);
      }
      for (const id of redoStacksRef.current.keys()) {
        if (!openIds.has(id)) redoStacksRef.current.delete(id);
      }
    }, [tabs]);

    useEffect(() => {
      if (!persistSession) return;
      persistString(ACTIVE_TAB_KEY, activeTabId);
    }, [activeTabId, persistSession]);

    useEffect(() => {
      if (!persistSession) return;
      persistJson(SETTINGS_STORAGE_KEY, settings);
    }, [settings, persistSession]);

    useEffect(() => {
      if (!isTauri) return;
      const visible = settings.showMenuBarIcon !== false;
      void (async () => {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('set_menu_bar_icon_visible', { visible });
        } catch {
          // Ignore if Tauri IPC is unavailable (e.g. simulated desktop preview)
        }
      })();
    }, [isTauri, settings.showMenuBarIcon]);

    const tauriInvokePromiseRef = useRef<
      Promise<typeof import('@tauri-apps/api/core').invoke> | null
    >(null);

    const getTauriInvoke = useCallback(() => {
      if (!tauriInvokePromiseRef.current) {
        tauriInvokePromiseRef.current = import('@tauri-apps/api/core').then((m) => m.invoke);
      }
      return tauriInvokePromiseRef.current;
    }, []);

    useEffect(() => {
      if (isTauri) {
        void getTauriInvoke();
      }
    }, [isTauri, getTauriInvoke]);

    useEffect(() => {
      if (typeof window === 'undefined' || isMacFixedCanvas) return;
      let rafId: number | null = null;
      const onResize = () => {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setViewportWidth(window.innerWidth);
        });
      };
      window.addEventListener('resize', onResize, { passive: true });
      return () => {
        window.removeEventListener('resize', onResize);
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }, [isMacFixedCanvas]);

    useEffect(() => {
      const el = perspectiveRef.current;
      if (!el) return;
      setCardWidth(el.clientWidth || 490);
      if (typeof ResizeObserver === 'undefined') return;
      let rafId: number | null = null;
      const ro = new ResizeObserver(() => {
        if (rafId !== null) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setCardWidth(el.clientWidth || 490);
        });
      });
      ro.observe(el);
      return () => {
        ro.disconnect();
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }, []);

    const wantChar = isCharOpen && !isFlipped;
    const wantUnits = isUnitsOpen && !isFlipped;
    const reqTauriLeft = wantChar ? LEFT_WING_SPAN : 0;
    const reqTauriRight = wantUnits ? RIGHT_WING_SPAN : 0;

    const prevTauriWingsRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });
    useLayoutEffect(() => {
      if (!isTauri) return;
      const leftWidth = reqTauriLeft;
      const rightWidth = reqTauriRight;
      const prevLeft = prevTauriWingsRef.current.left;
      const prevRight = prevTauriWingsRef.current.right;
      if (prevLeft === leftWidth && prevRight === rightWidth) {
        return;
      }
      prevTauriWingsRef.current = { left: leftWidth, right: rightWidth };

      let cancelled = false;
      let raf1: number | null = null;
      let raf2: number | null = null;

      const dispatchSync = () => {
        void (async () => {
          try {
            const invoke = await getTauriInvoke();
            if (cancelled) return;
            const res = await invoke<{ fits?: boolean } | null>('set_side_wings_layout', {
              leftWidth,
              rightWidth,
            });
            if (cancelled) return;
            const fits = Boolean(res?.fits);
            if (typeof window !== 'undefined') {
              setViewportWidth(window.innerWidth);
            }
            setTauriWingState({
              appliedLeft: fits ? leftWidth : 0,
              appliedRight: fits ? rightWidth : 0,
              fits,
            });
          } catch {
            if (cancelled) return;
            setTauriWingState({ appliedLeft: 0, appliedRight: 0, fits: false });
          }
        })();
      };

      const isOpeningWing = leftWidth > prevLeft || rightWidth > prevRight;
      if (isMacFixedCanvas && isOpeningWing) {
        raf1 = window.requestAnimationFrame(() => {
          raf2 = window.requestAnimationFrame(() => {
            if (!cancelled) dispatchSync();
          });
        });
      } else {
        dispatchSync();
      }

      return () => {
        cancelled = true;
        if (raf1 !== null) window.cancelAnimationFrame(raf1);
        if (raf2 !== null) window.cancelAnimationFrame(raf2);
      };
    }, [isTauri, isMacFixedCanvas, reqTauriLeft, reqTauriRight, getTauriInvoke]);

    const { charPlacement, unitsPlacement, wingShiftX, mountCharWing, mountUnitsWing } =
      useMemo(() => {
        if (isTauri) {
          const isSyncingTauri =
            reqTauriLeft !== tauriWingState.appliedLeft ||
            reqTauriRight !== tauriWingState.appliedRight;
          if (tauriWingState.fits || isSyncingTauri) {
            return {
              charPlacement: 'wing' as const,
              unitsPlacement: 'wing' as const,
              wingShiftX: 0,
              mountCharWing: wantChar,
              mountUnitsWing: wantUnits,
            };
          }
          return {
            charPlacement: 'tray' as const,
            unitsPlacement: 'tray' as const,
            wingShiftX: 0,
            mountCharWing: false,
            mountUnitsWing: false,
          };
        }

        const needL = wantChar ? LEFT_WING_SPAN : 0;
        const needR = wantUnits ? RIGHT_WING_SPAN : 0;
        let cPlace: 'wing' | 'tray' = 'tray';
        let uPlace: 'wing' | 'tray' = 'tray';

        if (cardWidth + needL + needR + 2 * VIEWPORT_EDGE_MARGIN <= viewportWidth) {
          cPlace = 'wing';
          uPlace = 'wing';
        } else if (wantChar && wantUnits) {
          const charFitsAlone =
            cardWidth + LEFT_WING_SPAN + 2 * VIEWPORT_EDGE_MARGIN <= viewportWidth;
          const unitsFitsAlone =
            cardWidth + RIGHT_WING_SPAN + 2 * VIEWPORT_EDGE_MARGIN <= viewportWidth;
          if (activeTrayPanel === 'char' && charFitsAlone) {
            cPlace = 'wing';
            uPlace = 'tray';
          } else if (activeTrayPanel === 'units' && unitsFitsAlone) {
            cPlace = 'tray';
            uPlace = 'wing';
          } else if (charFitsAlone) {
            cPlace = 'wing';
            uPlace = 'tray';
          } else if (unitsFitsAlone) {
            cPlace = 'tray';
            uPlace = 'wing';
          }
        }

        const effL = wantChar && cPlace === 'wing' ? LEFT_WING_SPAN : 0;
        const effR = wantUnits && uPlace === 'wing' ? RIGHT_WING_SPAN : 0;
        const unshiftedLeft = (viewportWidth - cardWidth) / 2;
        const minShift = VIEWPORT_EDGE_MARGIN + effL - unshiftedLeft;
        const maxShift = unshiftedLeft - VIEWPORT_EDGE_MARGIN - effR;
        const shiftX =
          minShift <= maxShift ? Math.round(Math.min(Math.max(0, minShift), maxShift)) : 0;

        return {
          charPlacement: cPlace,
          unitsPlacement: uPlace,
          wingShiftX: shiftX,
          mountCharWing: wantChar && cPlace === 'wing',
          mountUnitsWing: wantUnits && uPlace === 'wing',
        };
      }, [
        isTauri,
        wantChar,
        wantUnits,
        reqTauriLeft,
        reqTauriRight,
        viewportWidth,
        cardWidth,
        tauriWingState,
        activeTrayPanel,
      ]);

    useEffect(() => {
      if (isTauri || !embeddedInSite) return;
      const frame = stageRef.current?.parentElement;
      if (!frame) return;
      frame.style.setProperty('--wing-shift-x', `${wingShiftX}px`);
      return () => {
        frame.style.removeProperty('--wing-shift-x');
      };
    }, [isTauri, embeddedInSite, wingShiftX]);

    const bothWantTray =
      wantChar && wantUnits && charPlacement === 'tray' && unitsPlacement === 'tray';
    const displayCharOpen = wantChar && !(bothWantTray && activeTrayPanel === 'units');
    const displayUnitsOpen = wantUnits && !(bothWantTray && activeTrayPanel === 'char');

    const hasActiveTray =
      (displayCharOpen && charPlacement === 'tray') ||
      (displayUnitsOpen && unitsPlacement === 'tray');

    useEffect(() => {
      if (hasActiveTray) {
        requestAnimationFrame(() => sheetRef.current?.scrollActiveRowIntoView());
      }
    }, [hasActiveTray, displayCharOpen, displayUnitsOpen]);

    const handleCharOpenChange = useCallback(
      (open: boolean) => {
        if (open) {
          setActiveTrayPanel('char');
          if (charPlacement === 'tray' && unitsPlacement === 'tray') {
            setIsUnitsOpen(false);
          }
        }
        setIsCharOpen(open);
      },
      [charPlacement, unitsPlacement]
    );

    const handleUnitsOpenChange = useCallback(
      (open: boolean) => {
        if (open) {
          setActiveTrayPanel('units');
          if (charPlacement === 'tray' && unitsPlacement === 'tray') {
            setIsCharOpen(false);
          }
        }
        setIsUnitsOpen(open);
      },
      [charPlacement, unitsPlacement]
    );

    useEffect(() => {
      if (!persistSession) return;
      persistJson(ARCHIVED_TABS_KEY, archivedTabs);
    }, [archivedTabs, persistSession]);

    useEffect(() => {
      const prune = () =>
        setArchivedTabs((prev) => {
          const next = pruneExpiredArchives(prev, settings.archiveRetentionDays);
          return next.length === prev.length ? prev : next;
        });
      prune();
      const timer = window.setInterval(prune, 60_000);
      return () => window.clearInterval(timer);
    }, [settings.archiveRetentionDays]);

    const fxStateRef = useRef(fxState);
    fxStateRef.current = fxState;

    const handleRefreshRates = useCallback(
      async (notifyUser = false) => {
        const current = fxStateRef.current;
        // Manual sync: don't hit the providers more than once per 12h — rates only change daily.
        if (notifyUser && isWithinMinInterval(current)) {
          showToast('FX rates are up to date');
          return;
        }
        if (!notifyUser && !isAutoSyncDue(current)) return;
        setIsRefreshingFx(true);
        const updated = await fetchLiveExchangeRates(persistSession);
        setIsRefreshingFx(false);
        if (updated) {
          setFxState(updated);
          if (notifyUser) showToast('FX rates are up to date');
        } else if (notifyUser) {
          showToast('Offline — using cached FX rates');
        }
      },
      [showToast, persistSession]
    );

    // Auto-sync on load, then check hourly (cheap local check; only fetches when due).
    useEffect(() => {
      void handleRefreshRates(false);
      const timer = window.setInterval(() => void handleRefreshRates(false), 60 * 60 * 1000);
      return () => window.clearInterval(timer);
    }, [handleRefreshRates]);

    const activeTab = useMemo(
      () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
      [tabs, activeTabId]
    );

    const tauriWindowOpenStateRef = useRef({
      rowCount: activeTab.rows.length,
      isFlipped,
      isHelpOpen,
    });
    tauriWindowOpenStateRef.current = {
      rowCount: activeTab.rows.length,
      isFlipped,
      isHelpOpen,
    };

    useEffect(() => {
      if (!isTauri) return;
      const raf = requestAnimationFrame(() => {
        const { rowCount, isFlipped: flipped, isHelpOpen: helpOpen } =
          tauriWindowOpenStateRef.current;
        sheetRef.current?.scrollToBottom();
        if (!flipped && !helpOpen) {
          sheetRef.current?.focusRow(Math.max(0, rowCount - 1));
        }
      });

      let unlisten: (() => void) | null = null;
      let disposed = false;
      void (async () => {
        try {
          const { listen } = await import('@tauri-apps/api/event');
          const off = await listen('onc://window-opened', () => {
            requestAnimationFrame(() => {
              const { rowCount, isFlipped: flipped, isHelpOpen: helpOpen } =
                tauriWindowOpenStateRef.current;
              sheetRef.current?.scrollToBottom();
              if (!flipped && !helpOpen) {
                sheetRef.current?.focusRow(Math.max(0, rowCount - 1));
              }
            });
          });
          if (disposed) {
            off();
          } else {
            unlisten = off;
          }
        } catch {
          // Ignore when Tauri event API is unavailable
        }
      })();

      return () => {
        disposed = true;
        cancelAnimationFrame(raf);
        unlisten?.();
      };
    }, [isTauri]);

    const evaluatedRows = useMemo(
      () => evaluateSheet(activeTab.rows, settings, fxState.rates),
      [activeTab.rows, settings, fxState.rates]
    );

    const sheetTotalText = useMemo(
      () => computeSheetTotalText(evaluatedRows, settings, fxState.rates),
      [evaluatedRows, settings, fxState.rates]
    );

    const updateActiveTabRows = useCallback(
      (newRows: SheetRow[], newNextAutoVarIndex?: number, pushHistory = true) => {
        setTabs((prevTabs) =>
          prevTabs.map((t) => {
            if (t.id !== activeTab.id) return t;
            if (pushHistory) {
              const stack = undoStacksRef.current.get(t.id) ?? [];
              stack.push({ rows: t.rows, nextAutoVarIndex: t.nextAutoVarIndex });
              if (stack.length > 80) stack.shift();
              undoStacksRef.current.set(t.id, stack);
              redoStacksRef.current.set(t.id, []);
            }
            const safeRows =
              newRows.length > 0 ? newRows : [{ id: `row-${Date.now()}`, text: '' }];
            const shortCode = t.shortCode ?? generateUniqueShortCode(prevTabs, archivedTabs);
            return {
              ...t,
              shortCode,
              title: resolveTabTitle(safeRows, shortCode, t.title, t.isCustomTitle),
              rows: safeRows,
              nextAutoVarIndex: newNextAutoVarIndex ?? t.nextAutoVarIndex,
            };
          })
        );
      },
      [activeTab.id, archivedTabs]
    );

    const applyHistorySnapshot = useCallback(
      (snapshot: HistorySnapshot) => {
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== activeTab.id) return t;
            const shortCode = t.shortCode ?? generateUniqueShortCode(prev, archivedTabs);
            return {
              ...t,
              shortCode,
              title: resolveTabTitle(snapshot.rows, shortCode, t.title, t.isCustomTitle),
              rows: snapshot.rows,
              nextAutoVarIndex: snapshot.nextAutoVarIndex,
            };
          })
        );
      },
      [activeTab.id, archivedTabs]
    );

    const handleUndo = useCallback(() => {
      const stack = undoStacksRef.current.get(activeTab.id);
      if (!stack || stack.length === 0) return;
      const snapshot = stack.pop()!;
      const redoStack = redoStacksRef.current.get(activeTab.id) ?? [];
      redoStack.push({ rows: activeTab.rows, nextAutoVarIndex: activeTab.nextAutoVarIndex });
      redoStacksRef.current.set(activeTab.id, redoStack);
      applyHistorySnapshot(snapshot);
    }, [activeTab, applyHistorySnapshot]);

    const handleRedo = useCallback(() => {
      const redoStack = redoStacksRef.current.get(activeTab.id);
      if (!redoStack || redoStack.length === 0) return;
      const snapshot = redoStack.pop()!;
      const stack = undoStacksRef.current.get(activeTab.id) ?? [];
      stack.push({ rows: activeTab.rows, nextAutoVarIndex: activeTab.nextAutoVarIndex });
      undoStacksRef.current.set(activeTab.id, stack);
      applyHistorySnapshot(snapshot);
    }, [activeTab, applyHistorySnapshot]);

    const focusFreshHeadingRow = useCallback(() => {
      requestAnimationFrame(() => {
        sheetRef.current?.focusRow(0, 2);
      });
    }, []);

    const handleAddTab = useCallback(() => {
      const newTab = createFreshSheetTab(tabs, archivedTabs);
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
      setIsFlipped(false);
      focusFreshHeadingRow();
    }, [tabs, archivedTabs, focusFreshHeadingRow]);

    const canCloseActiveTab = useMemo(
      () => tabs.length > 1 || isTabWorthArchiving(activeTab),
      [tabs.length, activeTab]
    );

    const handleCloseTab = useCallback(
      (tabId: string) => {
        const targetTab = tabs.find((t) => t.id === tabId);
        if (!targetTab) return;
        const worthArchiving = isTabWorthArchiving(targetTab);
        if (tabs.length <= 1 && !worthArchiving) return;

        let nextArchivedList = archivedTabs;
        if (worthArchiving) {
          const archived = createArchivedTab(targetTab);
          nextArchivedList = [
            archived,
            ...pruneExpiredArchives(archivedTabs, settings.archiveRetentionDays),
          ];
          setArchivedTabs(nextArchivedList);
          showToast(`Archived "${targetTab.title}" (${settings.archiveRetentionDays}d)`);
        }

        undoStacksRef.current.delete(tabId);
        redoStacksRef.current.delete(tabId);

        if (tabs.length <= 1) {
          const freshTab = createFreshSheetTab([], nextArchivedList);
          setTabs([freshTab]);
          setActiveTabId(freshTab.id);
          focusFreshHeadingRow();
          return;
        }

        const idx = tabs.findIndex((t) => t.id === tabId);
        const filtered = tabs.filter((t) => t.id !== tabId);
        setTabs(filtered);
        if (tabId === activeTabId) {
          const fallback = filtered[Math.max(0, idx - 1)] ?? filtered[0];
          setActiveTabId(fallback.id);
        }
      },
      [
        tabs,
        archivedTabs,
        activeTabId,
        settings.archiveRetentionDays,
        showToast,
        focusFreshHeadingRow,
      ]
    );

    const handleRestoreArchivedTab = useCallback(
      (archiveId: string) => {
        const entry = archivedTabs.find((a) => a.archiveId === archiveId);
        if (!entry) return;

        const remainingArchives = archivedTabs.filter((a) => a.archiveId !== archiveId);
        const idTaken = tabs.some((t) => t.id === entry.tab.id);
        const codeTaken =
          !entry.tab.shortCode ||
          tabs.some((t) => t.shortCode?.toLowerCase() === entry.tab.shortCode?.toLowerCase());
        const shortCode = codeTaken
          ? generateUniqueShortCode(tabs, remainingArchives)
          : entry.tab.shortCode!;

        const restoredTab: CalculatorTab = {
          ...entry.tab,
          id: idTaken ? `tab-${Date.now().toString(36)}` : entry.tab.id,
          shortCode,
          title: resolveTabTitle(
            entry.tab.rows,
            shortCode,
            entry.tab.title,
            entry.tab.isCustomTitle
          ),
        };

        setArchivedTabs(remainingArchives);
        setTabs((prev) => {
          if (prev.length === 1 && !isTabWorthArchiving(prev[0])) {
            return [restoredTab];
          }
          return [...prev, restoredTab];
        });
        setActiveTabId(restoredTab.id);
        setIsFlipped(false);
        showToast(`Restored "${restoredTab.title}"`);
      },
      [archivedTabs, tabs, showToast]
    );

    const handleDeleteArchivedTab = useCallback((archiveId: string) => {
      setArchivedTabs((prev) => prev.filter((a) => a.archiveId !== archiveId));
    }, []);

    const handleRenameTab = useCallback(
      (tabId: string, newTitle: string) => {
        const clean = newTitle.trim();
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== tabId) return t;
            const shortCode = t.shortCode ?? generateUniqueShortCode(prev, archivedTabs);
            if (clean.length === 0) {
              return {
                ...t,
                shortCode,
                isCustomTitle: false,
                title: resolveTabTitle(t.rows, shortCode, undefined, false),
              };
            }
            if (!t.isCustomTitle && clean === t.title) {
              return { ...t, shortCode, isCustomTitle: false };
            }
            return {
              ...t,
              shortCode,
              isCustomTitle: true,
              title: clean,
            };
          })
        );
      },
      [archivedTabs]
    );

    const handleInsertExample = useCallback(
      (example: string) => {
        if (example === '/char') {
          setIsFlipped(false);
          requestAnimationFrame(() => {
            symbolToolbarRef.current?.openPicker();
          });
          return;
        }
        if (example === '/units') {
          setIsFlipped(false);
          requestAnimationFrame(() => unitsMenuRef.current?.open());
          return;
        }
        if (example === '/help') {
          setIsFlipped(false);
          setIsTourHelpMode(false);
          setIsHelpOpen(true);
          return;
        }
        const rows = activeTab.rows;
        const last = rows[rows.length - 1];
        const nextRows =
          last && last.text.trim().length === 0
            ? [
                ...rows.slice(0, -1),
                { ...last, text: example },
                { id: `row-${Date.now()}`, text: '' },
              ]
            : [
                ...rows,
                { id: `row-${Date.now()}-ex`, text: example },
                { id: `row-${Date.now()}`, text: '' },
              ];
        updateActiveTabRows(nextRows, undefined, true);
        setIsFlipped(false);
      },
      [activeTab.rows, updateActiveTabRows]
    );

    useImperativeHandle(
      ref,
      () => ({
        prepareTourSheet: (initialRows: SheetRow[], useDedicatedTab: boolean) => {
          setIsFlipped(false);
          setIsHelpOpen(false);
          setIsTourHelpMode(false);
          symbolToolbarRef.current?.closePicker();
          unitsMenuRef.current?.close();

          const safeRows = initialRows.length > 0 ? initialRows : [{ id: 't-1', text: '# ' }];

          if (!useDedicatedTab) {
            const targetId = tabs[0]?.id ?? 'tab-welcome';
            tourTargetTabIdRef.current = targetId;
            setTabs((prev) =>
              prev.map((t, idx) => {
                if (idx !== 0) return t;
                const shortCode = t.shortCode ?? generateUniqueShortCode(prev, archivedTabs);
                return {
                  ...t,
                  shortCode,
                  isCustomTitle: false,
                  title: resolveTabTitle(safeRows, shortCode, undefined, false),
                  rows: safeRows,
                };
              })
            );
            setActiveTabId(targetId);
            return;
          }

          tourTargetTabIdRef.current = LIVE_TOUR_TAB_ID;
          setTabs((prev) => {
            const existing = prev.find((t) => t.id === LIVE_TOUR_TAB_ID);
            if (existing) {
              const shortCode =
                existing.shortCode ?? generateUniqueShortCode(prev, archivedTabs);
              return prev.map((t) =>
                t.id === LIVE_TOUR_TAB_ID
                  ? {
                      ...t,
                      shortCode,
                      isCustomTitle: false,
                      title: resolveTabTitle(safeRows, shortCode, undefined, false),
                      rows: safeRows,
                    }
                  : t
              );
            }
            const shortCode = generateUniqueShortCode(prev, archivedTabs);
            const demoTab: CalculatorTab = {
              id: LIVE_TOUR_TAB_ID,
              shortCode,
              isCustomTitle: false,
              title: resolveTabTitle(safeRows, shortCode, undefined, false),
              nextAutoVarIndex: 1,
              rows: safeRows,
            };
            return [...prev, demoTab];
          });
          setActiveTabId(LIVE_TOUR_TAB_ID);
        },
        setTourRows: (rows: SheetRow[], typingRowId?: string | null) => {
          const targetId = tourTargetTabIdRef.current ?? activeTab.id;
          const safeRows = rows.length > 0 ? rows : [{ id: 't-1', text: '' }];
          if (typingRowId !== undefined) {
            setTourTypingRowId(typingRowId);
          }
          setTabs((prev) =>
            prev.map((t) => {
              if (t.id !== targetId) return t;
              const shortCode = t.shortCode ?? generateUniqueShortCode(prev, archivedTabs);
              return {
                ...t,
                shortCode,
                title: resolveTabTitle(safeRows, shortCode, t.title, t.isCustomTitle),
                rows: safeRows,
              };
            })
          );
        },
        setTourTypingRowId: (rowId: string | null) => {
          setTourTypingRowId(rowId);
        },
        openCharPickerForTour: () => {
          symbolToolbarRef.current?.openPicker({ focusSearch: false });
        },
        setCharSearchForTour: (query: string) => {
          symbolToolbarRef.current?.setSearchQuery(query);
        },
        closeCharPickerForTour: () => {
          symbolToolbarRef.current?.closePicker();
        },
        openUnitsForTour: () => {
          unitsMenuRef.current?.open({ focusSearch: false });
        },
        setUnitsFilterForTour: (query: string, category?: string | null) => {
          unitsMenuRef.current?.setDemoFilter(query, category);
        },
        closeUnitsForTour: () => {
          unitsMenuRef.current?.close();
        },
        openHelpForTour: () => {
          setIsTourHelpMode(true);
          setIsHelpOpen(true);
        },
        setHelpFilterForTour: (query: string, categories?: HelpCategoryId[]) => {
          helpDialogRef.current?.setDemoFilter(query, categories);
        },
        closeHelpForTour: () => {
          setIsHelpOpen(false);
          setIsTourHelpMode(false);
          helpDialogRef.current?.setDemoFilter('', []);
        },
        setFlippedForTour: (flipped: boolean) => {
          setIsFlipped(flipped);
        },
        setSettingsPatchForTour: (patch: Partial<CalculatorSettings>) => {
          setSettings((prev) => ({ ...prev, ...patch }));
          if (patch.theme !== undefined) {
            onCalcThemeChange?.(patch.theme);
          }
        },
        setThemeFromSite: (theme: ThemePreference) => {
          setSettings((prev) => ({ ...prev, theme }));
        },
        getCalcTheme: () => settings.theme,
        focusLastRow: () => {
          const lastIdx = Math.max(0, activeTab.rows.length - 1);
          sheetRef.current?.focusRow(lastIdx);
        },
      }),
      [
        tabs,
        archivedTabs,
        activeTab.id,
        activeTab.rows.length,
        settings.theme,
      ]
    );

    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const mod = e.metaKey || e.ctrlKey;

        if (e.key === 'Escape' && isFlipped && !isHelpOpen) {
          // Let an open popover (e.g. Currency picker) dismiss first before flipping out of Settings
          if (document.querySelector('[popover]:popover-open, [popover].\\:popover-open')) {
            return;
          }
          e.preventDefault();
          setIsFlipped(false);
          return;
        }

        if (mod && e.key.toLowerCase() === 't') {
          e.preventDefault();
          if (persistSession) markVisitorEdited();
          onUserInteract?.();
          handleAddTab();
          return;
        }

        if (
          mod &&
          e.key.toLowerCase() === 'w' &&
          canCloseActiveTab &&
          !isFlipped &&
          !isHelpOpen
        ) {
          e.preventDefault();
          if (persistSession) markVisitorEdited();
          onUserInteract?.();
          handleCloseTab(activeTabId);
          return;
        }

        if (mod && e.key === ',') {
          e.preventDefault();
          onUserInteract?.();
          setIsFlipped((v) => !v);
          return;
        }

        if ((mod && e.key === '/') || e.key === 'F1') {
          e.preventDefault();
          onUserInteract?.();
          setIsTourHelpMode(false);
          setIsHelpOpen(true);
          return;
        }

        if (mod && !e.altKey && e.key.toLowerCase() === 'z' && !isFlipped && !isHelpOpen) {
          e.preventDefault();
          onUserInteract?.();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }

        if (mod && /^[1-9]$/.test(e.key)) {
          const idx = Number(e.key) - 1;
          if (tabs[idx]) {
            e.preventDefault();
            onUserInteract?.();
            setActiveTabId(tabs[idx].id);
          }
        }
      };

      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [
      isFlipped,
      isHelpOpen,
      tabs,
      activeTabId,
      canCloseActiveTab,
      handleAddTab,
      handleCloseTab,
      handleUndo,
      handleRedo,
      onUserInteract,
    ]);

    const handleStageTrustedInteract = useCallback(
      (e: React.SyntheticEvent) => {
        if (e.nativeEvent.isTrusted) {
          if (persistSession) markVisitorEdited();
          setTourTypingRowId(null);
          onUserInteract?.();
        }
      },
      [onUserInteract, persistSession]
    );

    const handleUpdateSettings = useCallback(
      (patch: Partial<CalculatorSettings>) => {
        setSettings((prev) => ({ ...prev, ...patch }));
        if (patch.theme !== undefined) {
          onCalcThemeChange?.(patch.theme);
        }
      },
      [onCalcThemeChange]
    );

    const closeHelp = useCallback(() => {
      setIsHelpOpen(false);
      setIsTourHelpMode(false);
    }, []);

    const openManualHelp = useCallback(() => {
      setIsTourHelpMode(false);
      setIsHelpOpen(true);
    }, []);

    return (
      <div
        ref={stageRef}
        className={[
          'app-stage',
          'calculator-theme-scope',
          `font-scale-${settings.fontSize}`,
          `font-weight-${settings.fontWeight === 'light' ? 'light' : 'thick'}`,
          `font-depth-${settings.fontDepth === false ? 'off' : 'on'}`,
          isTauri ? 'is-tauri' : '',
          isMacFixedCanvas ? 'is-tauri-fixed-canvas' : '',
          embeddedInSite ? 'is-embedded-site' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-calc-theme={settings.theme}
        data-calc-resolved={resolvedCalcTheme}
        onPointerDownCapture={handleStageTrustedInteract}
        onKeyDownCapture={handleStageTrustedInteract}
      >
        <div
          className="calc-stage-cluster"
          style={
            !isTauri && !embeddedInSite && wingShiftX !== 0
              ? ({ '--wing-shift-x': `${wingShiftX}px` } as React.CSSProperties)
              : undefined
          }
        >
          <div
            ref={setLeftWingSlot}
            className={`calc-wing-host calc-wing-host-left${
              displayCharOpen && mountCharWing ? ' is-open' : ''
            }`}
          />

          <div ref={perspectiveRef} className="calc-perspective">
            <div className={`calc-flipper ${isFlipped ? 'is-flipped' : ''}`}>
              {/* FRONT FACE: Calculator */}
              <main
                className="calc-face calc-face-front"
                aria-label="on/c Calculator"
                inert={isFlipped}
              >
                <TabBar
                  tabs={tabs}
                  activeTabId={activeTab.id}
                  canCloseActiveTab={canCloseActiveTab}
                  isTabWorthArchiving={isTabWorthArchiving}
                  isTauri={isTauri}
                  updateAvailableVersion={updateAvailableVersion}
                  isInstallingUpdate={isInstallingUpdate}
                  onReviewUpdate={() => setIsFlipped(true)}
                  onSelectTab={setActiveTabId}
                  onAddTab={handleAddTab}
                  onCloseTab={handleCloseTab}
                  onRenameTab={handleRenameTab}
                  onFlipToSettings={() => setIsFlipped(true)}
                />

                <CalculatorSheet
                  ref={sheetRef}
                  tabId={activeTab.id}
                  rows={activeTab.rows}
                  evaluatedRows={evaluatedRows}
                  nextAutoVarIndex={activeTab.nextAutoVarIndex}
                  settings={settings}
                  tourTypingRowId={tourTypingRowId}
                  onUpdateRows={updateActiveTabRows}
                  onChangeAnswerColRatio={(ratio) => handleUpdateSettings({ answerColRatio: ratio })}
                  onOpenHelp={openManualHelp}
                  onOpenCharPicker={() => symbolToolbarRef.current?.openPicker()}
                  onOpenUnits={() => unitsMenuRef.current?.open()}
                  onNotify={showToast}
                />

                <div
                  ref={setBottomTraySlot}
                  className={`calc-bottom-tray-host${hasActiveTray ? ' is-open' : ''}`}
                />

                <footer className="calc-footer">
                  <SymbolToolbar
                    ref={symbolToolbarRef}
                    isOpen={displayCharOpen}
                    placement={charPlacement}
                    portalTarget={
                      charPlacement === 'wing'
                        ? mountCharWing
                          ? leftWingSlot
                          : null
                        : bottomTraySlot
                    }
                    onOpenChange={handleCharOpenChange}
                    onInsertSymbol={(sym) => sheetRef.current?.insertAtCursor(sym)}
                    onRestoreSheetFocus={() => sheetRef.current?.focusCurrentCursor()}
                    afterCharSlot={
                      <>
                        <UnitsMenu
                          ref={unitsMenuRef}
                          isOpen={displayUnitsOpen}
                          placement={unitsPlacement}
                          portalTarget={
                            unitsPlacement === 'wing'
                              ? mountUnitsWing
                                ? rightWingSlot
                                : null
                              : bottomTraySlot
                          }
                          onOpenChange={handleUnitsOpenChange}
                          onInsertUnit={(unitSym) =>
                            sheetRef.current?.insertAtCursor(unitSym, { padToken: true })
                          }
                          onRestoreSheetFocus={() => sheetRef.current?.focusCurrentCursor()}
                        />
                        <button
                          type="button"
                          className="sym-btn sym-more-btn"
                          data-tour-target="help-btn"
                          onClick={openManualHelp}
                          title="Syntax Reference (/help)"
                          aria-label="/help — Syntax Reference"
                        >
                          /help
                        </button>
                      </>
                    }
                  />

                  <div className="footer-right">
                    <div className="footer-status">
                      {toastMessage ? (
                        <span className="status-toast" role="status" aria-live="polite">
                          {toastMessage}
                        </span>
                      ) : sheetTotalText ? (
                        <span className="footer-total">Total: {sheetTotalText}</span>
                      ) : (
                        <span className="footer-muted">Type /help for syntax</span>
                      )}
                    </div>

                    <ExportMenu
                      tab={activeTab}
                      evaluatedRows={evaluatedRows}
                      totalText={sheetTotalText}
                      isTauri={isTauri}
                      onNotify={showToast}
                    />
                  </div>
                </footer>
              </main>

              {/* BACK FACE: Settings (180° Y-axis rotated) */}
              <aside
                className="calc-face calc-face-back"
                aria-label="Calculator Preferences"
                inert={!isFlipped}
              >
                <SettingsBack
                  isOpen={isFlipped}
                  settings={settings}
                  fxState={fxState}
                  isRefreshingFx={isRefreshingFx}
                  archivedTabs={archivedTabs}
                  appVersion={appVersion}
                  isTauri={isTauri}
                  updateAvailableVersion={updateAvailableVersion}
                  isCheckingUpdate={isCheckingUpdate}
                  isInstallingUpdate={isInstallingUpdate}
                  lastCheckResult={lastCheckResult}
                  lastCheckedAt={lastCheckedAt}
                  canCheckForUpdates={canCheckForUpdates}
                  toastMessage={toastMessage}
                  onCheckForUpdates={() => void checkForUpdates()}
                  onInstallUpdate={() => void installUpdate()}
                  onOpenReleasePage={() =>
                    void openReleasePage(updateAvailableVersion ?? appVersion)
                  }
                  onUpdateSettings={handleUpdateSettings}
                  onRefreshRates={() => void handleRefreshRates(true)}
                  onRestoreArchivedTab={handleRestoreArchivedTab}
                  onDeleteArchivedTab={handleDeleteArchivedTab}
                  onFlipBack={() => setIsFlipped(false)}
                />
              </aside>
            </div>

            {isHelpOpen && isTourHelpMode && (
              <div
                className="calc-inline-scrim"
                aria-hidden="true"
                onClick={() => {
                  setIsHelpOpen(false);
                  setIsTourHelpMode(false);
                }}
              />
            )}

            {/* Inline tour demo stays inside the card (positioned against .calc-perspective). */}
            {isTourHelpMode && isHelpOpen && (
              <Suspense fallback={null}>
                <HelpDialog
                  key="inline"
                  ref={helpDialogRef}
                  isOpen={isHelpOpen}
                  nonModalDemo={true}
                  onClose={closeHelp}
                  onInsertExample={handleInsertExample}
                />
              </Suspense>
            )}
          </div>

          <div
            ref={setRightWingSlot}
            className={`calc-wing-host calc-wing-host-right${
              displayUnitsOpen && mountUnitsWing ? ' is-open' : ''
            }`}
          />
        </div>

        {/* Manual modal help lives OUTSIDE .calc-perspective: WebKit (Tauri) fails to paint
            top-layer <dialog> content inside a `perspective` 3D context (only ::backdrop shows). */}
        {!isTourHelpMode && isHelpOpen && (
          <Suspense fallback={null}>
            <HelpDialog
              key="modal"
              ref={helpDialogRef}
              isOpen={isHelpOpen}
              nonModalDemo={false}
              onClose={closeHelp}
              onInsertExample={handleInsertExample}
            />
          </Suspense>
        )}
      </div>
    );
  }
);
App.displayName = 'App';
