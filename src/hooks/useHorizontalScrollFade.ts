import { RefObject, useEffect } from 'react';

/**
 * Toggles `.more-start` / `.more-end` classes on a horizontally scrollable strip
 * strictly when content overflows past the start or end edge.
 * Avoids WebKit's unsupported `animation-timeline: scroll()` fallback where
 * `fill-mode: both` immediately locks the start-edge fade on at `scrollLeft === 0`.
 */
export function useHorizontalScrollFade(
  ref: RefObject<HTMLElement | null>,
  active = true,
  depsKey?: string | number
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;

    const sync = () => {
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const pos = Math.abs(el.scrollLeft);
      el.classList.toggle('more-start', pos > 2);
      el.classList.toggle('more-end', maxScroll - pos > 2);
    };

    sync();
    const raf = requestAnimationFrame(sync);
    el.addEventListener('scroll', sync, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(sync);
      ro.observe(el);
    }

    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', sync);
      ro?.disconnect();
    };
  }, [ref, active, depsKey]);
}
