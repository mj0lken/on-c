import {
  ArchivedTab,
  ArchiveRetentionDays,
  CalculatorSettings,
  CalculatorTab,
  SheetRow,
  ThemePreference,
} from '../types';
import { pruneExpiredArchives } from './archive';
import {
  generateUniqueShortCode,
  normalizeLoadedTabs,
  resolveTabTitle,
} from './tabNaming';

export const TABS_STORAGE_KEY = 'onc-tabs-v1';
export const ACTIVE_TAB_KEY = 'onc-active-tab-v1';
export const ARCHIVED_TABS_KEY = 'onc-archived-tabs-v1';
export const SETTINGS_STORAGE_KEY = 'onc-settings-v1';
export const CALC_COLOR_SCHEME_KEY = 'onc-calc-color-scheme';
export const PAGE_COLOR_SCHEME_KEY = 'onc-page-color-scheme';
export const APP_SIZE_STORAGE_KEY = 'onc-app-size-v1';
export const VISITOR_EDITED_KEY = 'onc-visitor-edited-v1';
export const TOUR_COMPLETED_KEY = 'onc-tour-completed-v1';

export interface SavedAppSize {
  width: number;
  height: number;
}

export const DEFAULT_ANSWER_COL_RATIO = 0.38;
export const MIN_ANSWER_COL_RATIO = 0.22;
export const MAX_ANSWER_COL_RATIO = 0.68;

export function clampAnswerColRatio(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ANSWER_COL_RATIO;
  return Math.min(MAX_ANSWER_COL_RATIO, Math.max(MIN_ANSWER_COL_RATIO, value));
}

export const DEFAULT_SETTINGS: CalculatorSettings = {
  theme: 'dark',
  precision: 2,
  defaultCurrency: 'USD',
  angleUnit: 'deg',
  thousandsSeparator: 'space',
  fontSize: 'md',
  fontWeight: 'thick',
  fontDepth: true,
  answerColRatio: DEFAULT_ANSWER_COL_RATIO,
  showMenuBarIcon: true,
  accessibilityMode: false,
  archiveRetentionDays: 30,
};

export function createStarterTabs(): CalculatorTab[] {
  const shortCode = generateUniqueShortCode();
  const rows: SheetRow[] = [
    { id: 'r-1', text: '# Studio Trip' },
    { id: 'r-2', text: '120 + 45 * 3' },
    { id: 'r-3', text: 'ans - 15% // discount' },
    { id: 'r-4', text: '---' },
    { id: 'r-5', text: '# Expenses in EUR' },
    { id: 'r-6', text: 'Flight: $850 in EUR' },
    { id: 'r-7', text: 'Hotel: 4 200 SEK in EUR' },
    { id: 'r-8', text: 'sum' },
    { id: 'r-9', text: '---' },
    { id: 'r-10', text: 'Ramp angle: sin 30°' },
    { id: 'r-11', text: '' },
  ];
  return [
    {
      id: 'tab-welcome',
      shortCode,
      isCustomTitle: false,
      title: resolveTabTitle(rows, shortCode, undefined, false),
      nextAutoVarIndex: 1,
      rows,
    },
  ];
}

export function hasSavedVisitorData(): boolean {
  try {
    return (
      localStorage.getItem(VISITOR_EDITED_KEY) === '1' ||
      localStorage.getItem(TOUR_COMPLETED_KEY) === '1'
    );
  } catch {
    return false;
  }
}

export function markVisitorEdited(): void {
  persistString(VISITOR_EDITED_KEY, '1');
}

export function markTourCompleted(): void {
  persistString(TOUR_COMPLETED_KEY, '1');
}

function readOsPrefersMoreContrast(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-contrast: more)').matches
    : false;
}

export function loadSavedSettings(): CalculatorSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    const savedScheme = localStorage.getItem(CALC_COLOR_SCHEME_KEY) as ThemePreference | null;
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CalculatorSettings>;
      const retention: ArchiveRetentionDays =
        parsed.archiveRetentionDays === 7 ||
        parsed.archiveRetentionDays === 30 ||
        parsed.archiveRetentionDays === 90
          ? parsed.archiveRetentionDays
          : DEFAULT_SETTINGS.archiveRetentionDays;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        fontWeight:
          parsed.fontWeight === 'light' || parsed.fontWeight === 'thick'
            ? parsed.fontWeight
            : DEFAULT_SETTINGS.fontWeight,
        fontDepth:
          typeof parsed.fontDepth === 'boolean'
            ? parsed.fontDepth
            : DEFAULT_SETTINGS.fontDepth,
        answerColRatio:
          typeof parsed.answerColRatio === 'number'
            ? clampAnswerColRatio(parsed.answerColRatio)
            : DEFAULT_SETTINGS.answerColRatio,
        showMenuBarIcon:
          typeof parsed.showMenuBarIcon === 'boolean'
            ? parsed.showMenuBarIcon
            : DEFAULT_SETTINGS.showMenuBarIcon,
        accessibilityMode:
          typeof parsed.accessibilityMode === 'boolean'
            ? parsed.accessibilityMode
            : DEFAULT_SETTINGS.accessibilityMode,
        archiveRetentionDays: retention,
        theme:
          savedScheme === 'light' || savedScheme === 'dark' || savedScheme === 'system'
            ? savedScheme
            : parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system'
              ? parsed.theme
              : DEFAULT_SETTINGS.theme,
      };
    }
    if (savedScheme === 'light' || savedScheme === 'dark' || savedScheme === 'system') {
      return { ...DEFAULT_SETTINGS, theme: savedScheme };
    }
    const hasPriorTabs = localStorage.getItem(TABS_STORAGE_KEY) !== null;
    if (!hasPriorTabs) {
      return { ...DEFAULT_SETTINGS, accessibilityMode: readOsPrefersMoreContrast() };
    }
  } catch {
    // Ignore storage read failure
  }
  return DEFAULT_SETTINGS;
}

export function loadSavedArchivedTabs(retentionDays: ArchiveRetentionDays): ArchivedTab[] {
  try {
    const raw = localStorage.getItem(ARCHIVED_TABS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ArchivedTab[];
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (item) =>
            item &&
            typeof item.archiveId === 'string' &&
            typeof item.archivedAtEpochMs === 'number' &&
            item.tab &&
            Array.isArray(item.tab.rows)
        );
        const pruned = pruneExpiredArchives(valid, retentionDays);
        const migratedTabs = normalizeLoadedTabs(pruned.map((p) => p.tab));
        return pruned.map((entry, idx) => ({
          ...entry,
          tab: migratedTabs[idx],
        }));
      }
    }
  } catch {
    // Ignore storage read failure
  }
  return [];
}

export function loadSavedTabs(archivedTabs: ArchivedTab[] = []): CalculatorTab[] {
  try {
    const raw = localStorage.getItem(TABS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CalculatorTab[];
      if (Array.isArray(parsed) && parsed.length > 0 && Array.isArray(parsed[0].rows)) {
        return normalizeLoadedTabs(parsed, archivedTabs);
      }
    }
  } catch {
    // Ignore storage read failure
  }
  return createStarterTabs();
}

export function loadSavedActiveTabId(tabs: ReadonlyArray<CalculatorTab>): string {
  try {
    const savedId = localStorage.getItem(ACTIVE_TAB_KEY);
    if (savedId && tabs.some((t) => t.id === savedId)) {
      return savedId;
    }
    return tabs[0]?.id ?? 'tab-welcome';
  } catch {
    return tabs[0]?.id ?? 'tab-welcome';
  }
}

export function persistJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function persistString(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function resolveEffectiveScheme(
  theme: ThemePreference,
  osIsDark: boolean
): 'light' | 'dark' {
  if (theme === 'system') {
    return osIsDark ? 'dark' : 'light';
  }
  return theme;
}

export function derivePageThemeFromCalcTheme(
  calcTheme: ThemePreference,
  osIsDark: boolean
): 'light' | 'dark' {
  const effectiveCalc = resolveEffectiveScheme(calcTheme, osIsDark);
  return effectiveCalc === 'dark' ? 'light' : 'dark';
}

export function deriveCalcThemeFromPageTheme(pageTheme: 'light' | 'dark'): 'light' | 'dark' {
  return pageTheme === 'light' ? 'dark' : 'light';
}

export function loadPageTheme(): 'light' | 'dark' {
  const osIsDark =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false;
  try {
    const savedCalc = localStorage.getItem(CALC_COLOR_SCHEME_KEY);
    if (savedCalc === 'light' || savedCalc === 'dark' || savedCalc === 'system') {
      return derivePageThemeFromCalcTheme(savedCalc, osIsDark);
    }
    const savedPage = localStorage.getItem(PAGE_COLOR_SCHEME_KEY);
    if (savedPage === 'light' || savedPage === 'dark') {
      return savedPage;
    }
  } catch {
    // Ignore storage read failure
  }
  return 'light';
}

export function loadSavedAppSize(): SavedAppSize | null {
  try {
    const raw = localStorage.getItem(APP_SIZE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedAppSize>;
    if (
      typeof parsed.width === 'number' &&
      Number.isFinite(parsed.width) &&
      typeof parsed.height === 'number' &&
      Number.isFinite(parsed.height) &&
      parsed.width >= 320 &&
      parsed.height >= 340
    ) {
      return {
        width: Math.round(parsed.width),
        height: Math.round(parsed.height),
      };
    }
  } catch {
    // Ignore storage read failure
  }
  return null;
}

export function persistAppSize(size: SavedAppSize): void {
  persistJson(APP_SIZE_STORAGE_KEY, {
    width: Math.round(size.width),
    height: Math.round(size.height),
  });
}

function readOsPrefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
}

export function applyPageThemeToMeta(
  theme: ThemePreference,
  osIsDark = readOsPrefersDark(),
  persist = true
): void {
  const effective = resolveEffectiveScheme(theme, osIsDark);
  if (typeof document !== 'undefined') {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', theme === 'system' ? 'light dark' : theme);
    }
    document.documentElement.setAttribute('data-color-scheme', effective);
  }
  if (persist) {
    persistString(PAGE_COLOR_SCHEME_KEY, theme);
  }
}

export function syncMetaColorScheme(
  theme: ThemePreference,
  isTauri = false,
  osIsDark = readOsPrefersDark(),
  persist = true
): void {
  if (isTauri && typeof document !== 'undefined') {
    const effective = resolveEffectiveScheme(theme, osIsDark);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', theme === 'system' ? 'light dark' : theme);
    }
    document.documentElement.setAttribute('data-color-scheme', effective);
  }
  if (persist) {
    persistString(CALC_COLOR_SCHEME_KEY, theme);
  }
}
