import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeSettingsClockTick } from './SettingsBack';

function createMockDocument(initialState: DocumentVisibilityState = 'visible') {
  let state = initialState;
  const listeners = new Set<() => void>();
  return {
    get visibilityState(): DocumentVisibilityState {
      return state;
    },
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === 'visibilitychange' && typeof listener === 'function') {
        listeners.add(listener as () => void);
      }
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === 'visibilitychange' && typeof listener === 'function') {
        listeners.delete(listener as () => void);
      }
    },
    setVisibility(next: DocumentVisibilityState) {
      state = next;
      for (const fn of listeners) fn();
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

describe('SettingsBack 60s clock tick gating', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not schedule intervals when Settings is hidden or lastCheckedAt is null', () => {
    const doc = createMockDocument('visible');
    const onTick = vi.fn();

    const offHidden = subscribeSettingsClockTick({
      isVisible: false,
      lastCheckedAt: Date.now(),
      onTick,
      doc,
      setIntervalFn: (cb, ms) => Number(setInterval(cb, ms)),
      clearIntervalFn: (id) => clearInterval(id),
    });
    const offNoCheck = subscribeSettingsClockTick({
      isVisible: true,
      lastCheckedAt: null,
      onTick,
      doc,
      setIntervalFn: (cb, ms) => Number(setInterval(cb, ms)),
      clearIntervalFn: (id) => clearInterval(id),
    });

    vi.advanceTimersByTime(5 * 60_000);
    expect(onTick).not.toHaveBeenCalled();
    expect(doc.listenerCount()).toBe(0);

    offHidden();
    offNoCheck();
  });

  it('ticks immediately on open, pauses when document hides, and refreshes immediately on return', () => {
    const doc = createMockDocument('visible');
    const onTick = vi.fn();

    const dispose = subscribeSettingsClockTick({
      isVisible: true,
      lastCheckedAt: Date.now() - 10_000,
      onTick,
      doc,
      setIntervalFn: (cb, ms) => Number(setInterval(cb, ms)),
      clearIntervalFn: (id) => clearInterval(id),
    });

    // Immediate refresh on open
    expect(onTick).toHaveBeenCalledTimes(1);

    // 60s interval tick while visible
    vi.advanceTimersByTime(60_000);
    expect(onTick).toHaveBeenCalledTimes(2);

    // Hide document -> pauses interval completely
    doc.setVisibility('hidden');
    vi.advanceTimersByTime(5 * 60_000);
    expect(onTick).toHaveBeenCalledTimes(2);

    // Become visible again -> immediate refresh + resumes 60s interval
    doc.setVisibility('visible');
    expect(onTick).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(60_000);
    expect(onTick).toHaveBeenCalledTimes(4);

    // Cleanup removes listener and clears interval
    dispose();
    expect(doc.listenerCount()).toBe(0);
    vi.advanceTimersByTime(5 * 60_000);
    expect(onTick).toHaveBeenCalledTimes(4);
  });
});
