import { type RefObject, useEffect, useRef } from 'react';

/**
 * Toggles `.more-start` / `.more-end` classes on a horizontally scrollable strip
 * strictly when content overflows past the start or end edge.
 * Keeps `scroll` and `ResizeObserver` mounted across `depsKey` changes and
 * coalesces layout re-checks into `requestAnimationFrame`.
 */
export function useHorizontalScrollFade(
  ref: RefObject<HTMLElement | null>,
  active = true,
  depsKey?: string | number
): void {
  const scheduleSyncRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !active) {
      scheduleSyncRef.current = null;
      return;
    }

    let rafId: number | null = null;
    const sync = () => {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const pos = Math.abs(el.scrollLeft);
      el.classList.toggle('more-start', pos > 2);
      el.classList.toggle('more-end', maxScroll - pos > 2);
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        sync();
      });
    };

    scheduleSyncRef.current = scheduleSync;
    sync();
    scheduleSync();
    el.addEventListener('scroll', sync, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleSync);
      ro.observe(el);
    }

    return () => {
      scheduleSyncRef.current = null;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      el.removeEventListener('scroll', sync);
      ro?.disconnect();
    };
  }, [ref, active]);

  useEffect(() => {
    if (!active) return;
    scheduleSyncRef.current?.();
  }, [active, depsKey]);
}
