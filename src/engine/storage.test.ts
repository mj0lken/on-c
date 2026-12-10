import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  loadSavedSettings,
  SETTINGS_STORAGE_KEY,
  TABS_STORAGE_KEY,
} from './storage';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function stubMatchMedia(prefersMoreContrast: boolean): void {
  vi.stubGlobal('window', {
    matchMedia: (query: string) => ({
      matches: query === '(prefers-contrast: more)' ? prefersMoreContrast : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

describe('loadSavedSettings first-start prefers-contrast: more', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('enables accessibilityMode on clean first start when OS prefers-contrast: more', () => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    stubMatchMedia(true);

    const loaded = loadSavedSettings();
    expect(loaded.accessibilityMode).toBe(true);
  });

  it('never overrides persisted accessibilityMode on subsequent starts', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    stubMatchMedia(true);

    storage.setItem(
      SETTINGS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_SETTINGS, accessibilityMode: false })
    );

    const loaded = loadSavedSettings();
    expect(loaded.accessibilityMode).toBe(false);
  });

  it('defaults to false for existing legacy storage (prior tabs or settings without accessibilityMode)', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);
    stubMatchMedia(true);

    storage.setItem(TABS_STORAGE_KEY, '[]');
    expect(loadSavedSettings().accessibilityMode).toBe(false);

    storage.clear();
    const { accessibilityMode: _omit, ...legacySettings } = DEFAULT_SETTINGS;
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(legacySettings));
    expect(loadSavedSettings().accessibilityMode).toBe(false);
  });
});
