import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { clampAnswerColRatio, DEFAULT_ANSWER_COL_RATIO } from '../engine/storage';

const DIVIDER_PROXIMITY_PX = 18;
const KEYBOARD_RESIZE_STEP = 0.02;

interface UseColumnDividerOptions {
  paneRef: React.RefObject<HTMLDivElement | null>;
  ratio: number;
  disabled: boolean;
  onCommitRatio: (ratio: number) => void;
}

interface ActiveDrag {
  pointerId: number;
  target: HTMLDivElement;
  rectRight: number;
  rectWidth: number;
  grabOffsetX: number;
  latestRatio: number;
  rafId: number | null;
  cleanup: () => void;
}

export interface ColumnDividerController {
  liveRatio: number;
  answerPanePct: string;
  isDragging: boolean;
  isNear: boolean;
  onPanePointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPanePointerLeave: () => void;
  onDividerPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDividerDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  onDividerKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * Manages the proximity-revealed, draggable vertical column divider between the
 * expression pane and answer pane. Uses local state during drags for 60fps resizing
 * and commits the final ratio to settings once on release.
 */
export function useColumnDivider({
  paneRef,
  ratio,
  disabled,
  onCommitRatio,
}: UseColumnDividerOptions): ColumnDividerController {
  const clampedRatio = clampAnswerColRatio(ratio);
  const [isDragging, setIsDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [isNear, setIsNear] = useState(false);

  const nearRef = useRef(false);
  const activeDragRef = useRef<ActiveDrag | null>(null);
  const paneRectRef = useRef<{ right: number; width: number }>({ right: 0, width: 0 });
  const liveRatio = dragRatio ?? clampedRatio;

  const refreshPaneRect = useCallback(() => {
    const pane = paneRef.current;
    if (!pane) return;
    const rect = pane.getBoundingClientRect();
    paneRectRef.current = { right: rect.right, width: rect.width };
  }, [paneRef]);

  useEffect(() => {
    const pane = paneRef.current;
    if (!pane) return;
    refreshPaneRect();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(refreshPaneRect) : null;
    ro?.observe(pane);
    window.addEventListener('resize', refreshPaneRect);
    pane.addEventListener('pointerenter', refreshPaneRect);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', refreshPaneRect);
      pane.removeEventListener('pointerenter', refreshPaneRect);
    };
  }, [paneRef, refreshPaneRect]);

  const setNear = useCallback((next: boolean) => {
    if (nearRef.current === next) return;
    nearRef.current = next;
    setIsNear(next);
  }, []);

  // Ensure window listeners and pointer capture are released if unmounted mid-drag
  useEffect(() => {
    return () => {
      activeDragRef.current?.cleanup();
      activeDragRef.current = null;
    };
  }, []);

  const onPanePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || isDragging) return;
      const target = e.target;
      if (target instanceof Element && target.closest('.result-group')) {
        setNear(false);
        return;
      }
      let { right, width } = paneRectRef.current;
      if (width <= 0) {
        refreshPaneRect();
        ({ right, width } = paneRectRef.current);
      }
      if (width <= 0) return;
      const dividerX = right - width * liveRatio;
      setNear(Math.abs(e.clientX - dividerX) <= DIVIDER_PROXIMITY_PX);
    },
    [disabled, isDragging, liveRatio, refreshPaneRect, setNear]
  );

  const onPanePointerLeave = useCallback(() => {
    setNear(false);
  }, [setNear]);

  const onDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const pane = paneRef.current;
      if (!pane) return;

      e.preventDefault();
      e.stopPropagation();

      const target = e.currentTarget;
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic events without active pointer capture
      }

      const rect = pane.getBoundingClientRect();
      if (rect.width <= 0) return;

      activeDragRef.current?.cleanup();

      const startDividerX = rect.right - rect.width * liveRatio;
      const grabOffsetX = startDividerX - e.clientX;

      const onMove = (ev: PointerEvent) => {
        const drag = activeDragRef.current;
        if (!drag || drag.rectWidth <= 0) return;
        const nextDividerX = ev.clientX + drag.grabOffsetX;
        const nextRatio = clampAnswerColRatio((drag.rectRight - nextDividerX) / drag.rectWidth);
        drag.latestRatio = nextRatio;
        if (drag.rafId === null) {
          drag.rafId = window.requestAnimationFrame(() => {
            const active = activeDragRef.current;
            if (!active) return;
            active.rafId = null;
            setDragRatio(active.latestRatio);
          });
        }
      };

      const cleanup = () => {
        const drag = activeDragRef.current;
        if (drag && drag.rafId !== null) {
          window.cancelAnimationFrame(drag.rafId);
          drag.rafId = null;
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (target.hasPointerCapture?.(e.pointerId)) {
          try {
            target.releasePointerCapture(e.pointerId);
          } catch {
            // Ignore if already released
          }
        }
      };

      const onUp = (ev: PointerEvent) => {
        const drag = activeDragRef.current;
        if (!drag) return;
        if (drag.rafId !== null) {
          window.cancelAnimationFrame(drag.rafId);
          drag.rafId = null;
        }
        activeDragRef.current = null;
        cleanup();
        setIsDragging(false);
        setDragRatio(null);
        onCommitRatio(drag.latestRatio);

        const liveRect = pane.getBoundingClientRect();
        const insidePane =
          ev.clientX >= liveRect.left &&
          ev.clientX <= liveRect.right &&
          ev.clientY >= liveRect.top &&
          ev.clientY <= liveRect.bottom;
        if (!insidePane || liveRect.width <= 0) {
          setNear(false);
        } else {
          const dividerX = liveRect.right - liveRect.width * drag.latestRatio;
          setNear(Math.abs(ev.clientX - dividerX) <= DIVIDER_PROXIMITY_PX);
        }
      };

      activeDragRef.current = {
        pointerId: e.pointerId,
        target,
        rectRight: rect.right,
        rectWidth: rect.width,
        grabOffsetX,
        latestRatio: liveRatio,
        rafId: null,
        cleanup,
      };
      setIsDragging(true);
      setDragRatio(liveRatio);

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [liveRatio, onCommitRatio, paneRef, setNear]
  );

  const onDividerDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      onCommitRatio(DEFAULT_ANSWER_COL_RATIO);
      const pane = paneRef.current;
      if (!pane) return;
      const rect = pane.getBoundingClientRect();
      const nextDividerX = rect.right - rect.width * DEFAULT_ANSWER_COL_RATIO;
      setNear(Math.abs(e.clientX - nextDividerX) <= DIVIDER_PROXIMITY_PX);
    },
    [onCommitRatio, paneRef, setNear]
  );

  const onDividerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onCommitRatio(clampAnswerColRatio(liveRatio + KEYBOARD_RESIZE_STEP));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onCommitRatio(clampAnswerColRatio(liveRatio - KEYBOARD_RESIZE_STEP));
      } else if (e.key === 'Home' || e.key === '0') {
        e.preventDefault();
        onCommitRatio(DEFAULT_ANSWER_COL_RATIO);
      }
    },
    [liveRatio, onCommitRatio]
  );

  return {
    liveRatio,
    answerPanePct: `${(liveRatio * 100).toFixed(2)}%`,
    isDragging,
    isNear: !disabled && isNear,
    onPanePointerMove,
    onPanePointerLeave,
    onDividerPointerDown,
    onDividerDoubleClick,
    onDividerKeyDown,
  };
}
