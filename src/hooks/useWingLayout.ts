import { RefObject, useLayoutEffect, useRef, useState } from 'react';

const CHAR_WING_WIDTH = 240;
const UNITS_WING_WIDTH = 268;
const WING_GAP = 10;
export const LEFT_WING_SPAN = CHAR_WING_WIDTH + WING_GAP;
export const RIGHT_WING_SPAN = UNITS_WING_WIDTH + WING_GAP;
const VIEWPORT_EDGE_MARGIN = 12;

export type WingPlacement = 'wing' | 'tray';

interface UseWingLayoutOptions {
  isTauri: boolean;
  isMacFixedCanvas: boolean;
  embeddedInSite: boolean;
  wantChar: boolean;
  wantUnits: boolean;
  activeTrayPanel: 'char' | 'units';
  stageRef: RefObject<HTMLDivElement | null>;
  clusterRef: RefObject<HTMLDivElement | null>;
  perspectiveRef: RefObject<HTMLDivElement | null>;
  getTauriInvoke: () => Promise<typeof import('@tauri-apps/api/core').invoke>;
}

export interface WingLayoutResult {
  charPlacement: WingPlacement;
  unitsPlacement: WingPlacement;
  mountCharWing: boolean;
  mountUnitsWing: boolean;
}

interface DiscretePlacementState {
  charPlacement: WingPlacement;
  unitsPlacement: WingPlacement;
}

function computeWebWingPlacement(
  viewportWidth: number,
  cardWidth: number,
  wantChar: boolean,
  wantUnits: boolean,
  activeTrayPanel: 'char' | 'units'
): { charPlacement: WingPlacement; unitsPlacement: WingPlacement; shiftX: number } {
  const needL = wantChar ? LEFT_WING_SPAN : 0;
  const needR = wantUnits ? RIGHT_WING_SPAN : 0;
  let cPlace: WingPlacement = 'tray';
  let uPlace: WingPlacement = 'tray';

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

  return { charPlacement: cPlace, unitsPlacement: uPlace, shiftX };
}

export function useWingLayout({
  isTauri,
  isMacFixedCanvas,
  embeddedInSite,
  wantChar,
  wantUnits,
  activeTrayPanel,
  stageRef,
  clusterRef,
  perspectiveRef,
  getTauriInvoke,
}: UseWingLayoutOptions): WingLayoutResult {
  const [webPlacement, setWebPlacement] = useState<DiscretePlacementState>({
    charPlacement: 'tray',
    unitsPlacement: 'tray',
  });
  const [tauriWingState, setTauriWingState] = useState<{
    appliedLeft: number;
    appliedRight: number;
    fits: boolean;
  }>({
    appliedLeft: 0,
    appliedRight: 0,
    fits: true,
  });

  const reqTauriLeft = wantChar ? LEFT_WING_SPAN : 0;
  const reqTauriRight = wantUnits ? RIGHT_WING_SPAN : 0;
  const prevTauriWingsRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });

  // Tauri native window wing synchronization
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

  // Web wing placement & imperative `--wing-shift-x`:
  // Only attaches `window.resize` and `.calc-perspective` `ResizeObserver` while a wing is open.
  const anyWingWanted = wantChar || wantUnits;
  useLayoutEffect(() => {
    if (isTauri) return;

    const shiftTarget = embeddedInSite
      ? stageRef.current?.parentElement
      : clusterRef.current;

    const writeShiftX = (shiftX: number) => {
      if (!shiftTarget) return;
      if (shiftX !== 0) {
        shiftTarget.style.setProperty('--wing-shift-x', `${shiftX}px`);
      } else {
        shiftTarget.style.removeProperty('--wing-shift-x');
      }
    };

    if (!anyWingWanted) {
      writeShiftX(0);
      return;
    }

    const measureAndApply = () => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
      const cw = perspectiveRef.current?.clientWidth || 490;
      const { charPlacement, unitsPlacement, shiftX } = computeWebWingPlacement(
        vw,
        cw,
        wantChar,
        wantUnits,
        activeTrayPanel
      );
      writeShiftX(shiftX);
      setWebPlacement((prev) =>
        prev.charPlacement === charPlacement && prev.unitsPlacement === unitsPlacement
          ? prev
          : { charPlacement, unitsPlacement }
      );
    };

    // Synchronously read initial bounds when a wing opens
    measureAndApply();

    let rafId: number | null = null;
    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measureAndApply();
      });
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', scheduleMeasure, { passive: true });
    }

    let ro: ResizeObserver | null = null;
    const perspectiveEl = perspectiveRef.current;
    if (perspectiveEl && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleMeasure);
      ro.observe(perspectiveEl);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', scheduleMeasure);
      }
      ro?.disconnect();
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      writeShiftX(0);
    };
  }, [
    isTauri,
    embeddedInSite,
    anyWingWanted,
    wantChar,
    wantUnits,
    activeTrayPanel,
    stageRef,
    clusterRef,
    perspectiveRef,
  ]);

  if (isTauri) {
    const isSyncingTauri =
      reqTauriLeft !== tauriWingState.appliedLeft ||
      reqTauriRight !== tauriWingState.appliedRight;
    const holdTauriMount = tauriWingState.fits || isSyncingTauri;
    if (holdTauriMount) {
      return {
        charPlacement: 'wing',
        unitsPlacement: 'wing',
        mountCharWing: wantChar,
        mountUnitsWing: wantUnits,
      };
    }
    return {
      charPlacement: 'tray',
      unitsPlacement: 'tray',
      mountCharWing: false,
      mountUnitsWing: false,
    };
  }

  return {
    charPlacement: webPlacement.charPlacement,
    unitsPlacement: webPlacement.unitsPlacement,
    mountCharWing: wantChar && webPlacement.charPlacement === 'wing',
    mountUnitsWing: wantUnits && webPlacement.unitsPlacement === 'wing',
  };
}
