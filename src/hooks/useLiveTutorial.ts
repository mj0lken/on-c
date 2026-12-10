import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppHandle } from '../App';
import type { SheetRow } from '../types';

export interface TourCursorPatch {
  visible?: boolean;
  targetSelector?: string | null;
  alignX?: number;
  alignY?: number;
  offsetX?: number;
  offsetY?: number;
  click?: boolean;
  bumpTopLayer?: boolean;
}

export interface TourCursorState {
  visible: boolean;
  targetSelector: string | null;
  alignX: number;
  alignY: number;
  offsetX: number;
  offsetY: number;
  clicking: boolean;
  clickSeq: number;
  topLayerBumpSeq: number;
}

export const TOUR_SPEED = 0.8;

function scaleTourMs(ms: number): number {
  return Math.max(16, Math.round(ms / TOUR_SPEED));
}

interface TimelineFrame {
  delayMs: number;
  cursor?: TourCursorPatch;
  run: (app: AppHandle) => void;
}

function cloneRows(rows: ReadonlyArray<SheetRow>): SheetRow[] {
  return rows.map((r) => ({ ...r }));
}

const MATH_FINISHED_ROWS: SheetRow[] = [
  { id: 't-1', text: '# Studio Trip' },
  { id: 't-2', text: '120 + 45 * 3', autoVar: 'ans1' },
  { id: 't-3', text: 'ans - 15% // discount' },
  { id: 't-4', text: '---' },
];

const CURRENCY_FINISHED_ROWS: SheetRow[] = [
  ...MATH_FINISHED_ROWS,
  { id: 't-5', text: '# Expenses in EUR' },
  { id: 't-6', text: 'Flight: $850 in EUR' },
  { id: 't-7', text: 'Hotel: 4 200 SEK in EUR' },
  { id: 't-8', text: 'sum' },
  { id: 't-9', text: '---' },
];

const CHAR_FINISHED_ROWS: SheetRow[] = [
  ...CURRENCY_FINISHED_ROWS,
  { id: 't-10', text: 'Ramp angle: sin 30°' },
];

const UNITS_FINISHED_ROWS: SheetRow[] = [
  ...CHAR_FINISHED_ROWS,
  { id: 't-11', text: 'Distance: 5 km in mi' },
];

const FINAL_TOUR_ROWS: SheetRow[] = [...UNITS_FINISHED_ROWS, { id: 't-12', text: '' }];

function appendTypingFrames(
  frames: TimelineFrame[],
  prefixRows: ReadonlyArray<SheetRow>,
  rowId: string,
  targetText: string,
  startFromText = '',
  charDelayMs = 34,
  afterLinePauseMs = 320,
  autoVar?: string
): SheetRow[] {
  for (let i = startFromText.length + 1; i <= targetText.length; i++) {
    const partial = targetText.slice(0, i);
    const snapshot: SheetRow[] = [
      ...cloneRows(prefixRows),
      { id: rowId, text: partial, ...(i === targetText.length && autoVar ? { autoVar } : {}) },
    ];
    frames.push({
      delayMs: i === targetText.length ? afterLinePauseMs : charDelayMs,
      run: (app) => app.setTourRows(snapshot, rowId),
    });
  }
  return [
    ...cloneRows(prefixRows),
    { id: rowId, text: targetText, ...(autoVar ? { autoVar } : {}) },
  ];
}

function buildTutorialTimeline(): TimelineFrame[] {
  const frames: TimelineFrame[] = [];

  // --- STEP 1: MATH & ANS ---
  frames.push({
    delayMs: 420,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-row="t-1"]',
      alignX: 0.16,
      alignY: 0.55,
      offsetX: 0,
      offsetY: 0,
    },
    run: (app) => {
      app.closeCharPickerForTour();
      app.closeUnitsForTour();
      app.closeHelpForTour();
      app.setFlippedForTour(false);
      app.setSettingsPatchForTour({ theme: 'dark' });
      app.setTourRows([{ id: 't-1', text: '# ' }], null);
    },
  });

  frames.push({
    delayMs: 220,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-row="t-1"]',
      alignX: 0.16,
      alignY: 0.55,
      click: true,
    },
    run: (app) => app.setTourTypingRowId('t-1'),
  });

  // Gently park cursor aside so the sheet text & results remain unobstructed while typing
  frames.push({
    delayMs: 120,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="sheet"]',
      alignX: 0.68,
      alignY: 0.58,
    },
    run: () => {},
  });

  let rows = appendTypingFrames(frames, [], 't-1', '# Studio Trip', '# ', 36, 320);
  rows = appendTypingFrames(frames, rows, 't-2', '120 + 45 * 3', '', 32, 360, 'ans1');
  rows = appendTypingFrames(frames, rows, 't-3', 'ans - 15% // discount', '', 30, 400);
  rows = appendTypingFrames(frames, rows, 't-4', '---', '', 50, 280);

  // --- STEP 2: CURRENCY ---
  frames.push({
    delayMs: 320,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-row="t-4"]',
      alignX: 0.18,
      alignY: 0.9,
      offsetY: 12,
    },
    run: (app) => {
      app.closeCharPickerForTour();
      app.closeUnitsForTour();
      app.closeHelpForTour();
      app.setFlippedForTour(false);
      app.setTourRows(cloneRows(MATH_FINISHED_ROWS), 't-4');
    },
  });

  frames.push({
    delayMs: 180,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="sheet"]',
      alignX: 0.66,
      alignY: 0.72,
      click: true,
    },
    run: () => {},
  });

  rows = cloneRows(MATH_FINISHED_ROWS);
  rows = appendTypingFrames(frames, rows, 't-5', '# Expenses in EUR', '', 26, 220);
  rows = appendTypingFrames(frames, rows, 't-6', 'Flight: $850 in EUR', '', 32, 360);
  rows = appendTypingFrames(frames, rows, 't-7', 'Hotel: 4 200 SEK in EUR', '', 32, 360);
  rows = appendTypingFrames(frames, rows, 't-8', 'sum', '', 60, 420);
  rows = appendTypingFrames(frames, rows, 't-9', '---', '', 50, 260);

  // --- STEP 3: /char QUICK SYMBOLS (CURSOR CLICKS /char BUTTON) ---
  frames.push({
    delayMs: 220,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="sheet"]',
      alignX: 0.62,
      alignY: 0.76,
    },
    run: (app) => {
      app.closeCharPickerForTour();
      app.closeUnitsForTour();
      app.closeHelpForTour();
      app.setFlippedForTour(false);
      app.setTourRows(cloneRows(CURRENCY_FINISHED_ROWS), null);
    },
  });

  rows = cloneRows(CURRENCY_FINISHED_ROWS);
  rows = appendTypingFrames(frames, rows, 't-10', 'Ramp angle: sin 30', '', 34, 240);

  // Glide cursor deliberately down-left to the `/char` button
  frames.push({
    delayMs: 520,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="char-btn"]',
      alignX: 0.5,
      alignY: 0.55,
      offsetX: 0,
      offsetY: 0,
    },
    run: () => {},
  });

  // Click `/char` button -> opens searchable symbol popover
  frames.push({
    delayMs: 260,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="char-btn"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 380,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="char-search"]',
      alignX: 0.36,
      alignY: 0.55,
      bumpTopLayer: true,
    },
    run: (app) => {
      app.openCharPickerForTour();
    },
  });

  frames.push({
    delayMs: 180,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="char-search"]',
      alignX: 0.36,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  for (const q of ['d', 'de', 'deg']) {
    frames.push({
      delayMs: q === 'deg' ? 480 : 95,
      run: (app) => app.setCharSearchForTour(q),
    });
  }

  // Glide cursor down to the `° Degrees` row in `/char` and click it
  frames.push({
    delayMs: 420,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="char-item-deg"]',
      alignX: 0.42,
      alignY: 0.55,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 240,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="char-item-deg"]',
      alignX: 0.42,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  // Clicking `°` inserts it into the live sheet while `/char` stays open as a persistent left wing
  frames.push({
    delayMs: 420,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-row="t-10"]',
      alignX: 0.45,
      alignY: 0.55,
    },
    run: (app) => {
      app.setTourRows(cloneRows(CHAR_FINISHED_ROWS), null);
    },
  });

  // --- STEP 4: /units RIGHT SIDE WING (OPENS ALONGSIDE /char FOR DIRECT UNIT INSERTION) ---
  rows = cloneRows(CHAR_FINISHED_ROWS);
  rows = appendTypingFrames(frames, rows, 't-11', 'Distance: 5', '', 32, 220);

  // Glide cursor to `/units` button and click -> opens persistent right wing alongside `/char`
  frames.push({
    delayMs: 420,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-btn"]',
      alignX: 0.5,
      alignY: 0.55,
      offsetX: 0,
      offsetY: 0,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 240,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-btn"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 400,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-chip-length"]',
      alignX: 0.5,
      alignY: 0.55,
      bumpTopLayer: true,
    },
    run: (app) => {
      app.openUnitsForTour();
      app.setUnitsFilterForTour('', null);
    },
  });

  // Click `Length` category chip
  frames.push({
    delayMs: 240,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-chip-length"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: (app) => app.setUnitsFilterForTour('', 'length'),
  });

  // Click `km` to insert directly into the uncovered sheet
  frames.push({
    delayMs: 360,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-item-length-km"]',
      alignX: 0.42,
      alignY: 0.55,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 220,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-item-length-km"]',
      alignX: 0.42,
      alignY: 0.55,
      click: true,
    },
    run: (app) => {
      app.setTourRows(
        [...cloneRows(CHAR_FINISHED_ROWS), { id: 't-11', text: 'Distance: 5 km' }],
        't-11'
      );
    },
  });

  // Type ` in` while `/units` stays open right beside the sheet
  rows = appendTypingFrames(
    frames,
    cloneRows(CHAR_FINISHED_ROWS),
    't-11',
    'Distance: 5 km in',
    'Distance: 5 km',
    45,
    180
  );

  // Click `mi` to finish `Distance: 5 km in mi` -> `3.11 mi`
  frames.push({
    delayMs: 340,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-item-length-mi"]',
      alignX: 0.42,
      alignY: 0.55,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 220,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-item-length-mi"]',
      alignX: 0.42,
      alignY: 0.55,
      click: true,
    },
    run: (app) => {
      app.setTourRows(cloneRows(UNITS_FINISHED_ROWS), null);
    },
  });

  // Pause briefly so the visitor sees both side wings flanking the live calculation, then close `/units`
  frames.push({
    delayMs: 650,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-close"]',
      alignX: 0.5,
      alignY: 0.55,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 220,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="units-close"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: (app) => {
      app.closeUnitsForTour();
      app.closeCharPickerForTour();
    },
  });

  // --- STEP 5: /help SYNTAX REFERENCE (CURSOR CLICKS /help BUTTON) ---
  frames.push({
    delayMs: 460,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="help-btn"]',
      alignX: 0.5,
      alignY: 0.55,
      offsetX: 0,
      offsetY: 0,
    },
    run: (app) => {
      app.closeCharPickerForTour();
      app.closeUnitsForTour();
      app.closeHelpForTour();
      app.setFlippedForTour(false);
      app.setTourRows(cloneRows(FINAL_TOUR_ROWS), null);
    },
  });

  // Click `/help` button -> opens inline syntax reference
  frames.push({
    delayMs: 250,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="help-btn"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 420,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="help-topic-currency"]',
      alignX: 0.5,
      alignY: 0.55,
      bumpTopLayer: true,
    },
    run: (app) => {
      app.openHelpForTour();
      app.setHelpFilterForTour('', []);
    },
  });

  // Click `Currencies` topic chip
  frames.push({
    delayMs: 240,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="help-topic-currency"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: (app) => app.setHelpFilterForTour('', ['currency']),
  });

  // Glide to `/help` search input and type `sek`
  frames.push({
    delayMs: 360,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="help-search"]',
      alignX: 0.35,
      alignY: 0.55,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 180,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="help-search"]',
      alignX: 0.35,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  for (const q of ['s', 'se', 'sek']) {
    frames.push({
      delayMs: q === 'sek' ? 920 : 90,
      run: (app) => app.setHelpFilterForTour(q, ['currency']),
    });
  }

  // Glide to `×` close button and click it
  frames.push({
    delayMs: 400,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="help-close"]',
      alignX: 0.5,
      alignY: 0.55,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 220,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="help-close"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 320,
    run: (app) => app.closeHelpForTour(),
  });

  // --- STEP 5: SETTINGS (CURSOR CLICKS GEAR ICON -> 180° 3D FLIP) ---
  frames.push({
    delayMs: 520,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="settings-btn"]',
      alignX: 0.5,
      alignY: 0.55,
      offsetX: 0,
      offsetY: 0,
    },
    run: (app) => {
      app.closeCharPickerForTour();
      app.closeUnitsForTour();
      app.closeHelpForTour();
      app.setFlippedForTour(false);
      app.setTourRows(cloneRows(FINAL_TOUR_ROWS), null);
    },
  });

  // Click gear icon -> flips 180° to Settings back-face
  frames.push({
    delayMs: 260,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="settings-btn"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 680,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="settings-theme-light"]',
      alignX: 0.5,
      alignY: 0.55,
    },
    run: (app) => app.setFlippedForTour(true),
  });

  // Click `Light` to switch theme at the end of the tutorial (flips calculator to light & page to dark)
  frames.push({
    delayMs: 260,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="settings-theme-light"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: (app) => app.setSettingsPatchForTour({ theme: 'light' }),
  });

  // Pause so visitor sees the switched theme in Settings
  frames.push({
    delayMs: 920,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="settings-theme-light"]',
      alignX: 0.5,
      alignY: 0.55,
    },
    run: () => {},
  });

  // Glide cursor up to `← Back` and click it to rotate 180° back to sheet
  frames.push({
    delayMs: 460,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="settings-back"]',
      alignX: 0.5,
      alignY: 0.55,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 240,
    cursor: {
      visible: true,
      targetSelector: '[data-tour-target="settings-back"]',
      alignX: 0.5,
      alignY: 0.55,
      click: true,
    },
    run: () => {},
  });

  frames.push({
    delayMs: 650,
    cursor: {
      visible: false,
      targetSelector: null,
    },
    run: (app) => {
      app.setFlippedForTour(false);
      app.setTourTypingRowId(null);
    },
  });

  return frames;
}

const INITIAL_CURSOR_STATE: TourCursorState = {
  visible: false,
  targetSelector: null,
  alignX: 0.5,
  alignY: 0.55,
  offsetX: 0,
  offsetY: 0,
  clicking: false,
  clickSeq: 0,
  topLayerBumpSeq: 0,
};

export interface LiveTutorialController {
  isPlaying: boolean;
  isFinished: boolean;
  cursor: TourCursorState;
  togglePlayPause: () => void;
  replayFromStart: () => void;
  yieldToVisitor: () => void;
}

export function useLiveTutorial(
  appRef: RefObject<AppHandle | null>,
  suppressAutoStart = false
): LiveTutorialController {
  const [prefersReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  const shouldAutoStart = !suppressAutoStart && !prefersReducedMotion;

  const [isPlaying, setIsPlaying] = useState<boolean>(shouldAutoStart);
  const [isFinished, setIsFinished] = useState<boolean>(false);
  const [runEpoch, setRunEpoch] = useState<number>(0);
  const [cursor, setCursor] = useState<TourCursorState>(INITIAL_CURSOR_STATE);

  const needsTimeline = !suppressAutoStart || isPlaying;
  const frames = useMemo(() => (needsTimeline ? buildTutorialTimeline() : []), [needsTimeline]);

  const frameIdxRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const clickResetTimerRef = useRef<number | null>(null);
  const useDedicatedTabRef = useRef<boolean>(false);
  const sheetPreparedRef = useRef<boolean>(false);

  const clearScheduledFrame = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (clickResetTimerRef.current !== null) {
      window.clearTimeout(clickResetTimerRef.current);
      clickResetTimerRef.current = null;
    }
  }, []);

  const hideCursorAndCaret = useCallback(() => {
    setCursor((prev) =>
      prev.visible || prev.clicking ? { ...prev, visible: false, clicking: false } : prev
    );
    appRef.current?.setTourTypingRowId(null);
  }, [appRef]);

  useEffect(() => {
    if (!isPlaying) {
      clearScheduledFrame();
      hideCursorAndCaret();
      return;
    }

    const tick = () => {
      const app = appRef.current;
      if (!app) {
        timerRef.current = window.setTimeout(tick, 120);
        return;
      }

      if (!sheetPreparedRef.current) {
        sheetPreparedRef.current = true;
        app.prepareTourSheet([{ id: 't-1', text: '# ' }], useDedicatedTabRef.current);
      }

      const idx = frameIdxRef.current;
      if (idx >= frames.length) {
        setIsPlaying(false);
        setIsFinished(true);
        hideCursorAndCaret();
        return;
      }

      const frame = frames[idx];

      frame.run(app);

      if (frame.cursor) {
        const patch = frame.cursor;
        setCursor((prev) => ({
          visible: patch.visible ?? prev.visible,
          targetSelector:
            patch.targetSelector !== undefined ? patch.targetSelector : prev.targetSelector,
          alignX: patch.alignX ?? prev.alignX,
          alignY: patch.alignY ?? prev.alignY,
          offsetX: patch.offsetX !== undefined ? patch.offsetX : prev.offsetX,
          offsetY: patch.offsetY !== undefined ? patch.offsetY : prev.offsetY,
          clicking: Boolean(patch.click),
          clickSeq: patch.click ? prev.clickSeq + 1 : prev.clickSeq,
          topLayerBumpSeq: patch.bumpTopLayer ? prev.topLayerBumpSeq + 1 : prev.topLayerBumpSeq,
        }));

        if (patch.click) {
          if (clickResetTimerRef.current !== null) {
            window.clearTimeout(clickResetTimerRef.current);
          }
          clickResetTimerRef.current = window.setTimeout(() => {
            setCursor((prev) => ({ ...prev, clicking: false }));
          }, scaleTourMs(210));
        }
      }

      frameIdxRef.current = idx + 1;
      timerRef.current = window.setTimeout(tick, scaleTourMs(frame.delayMs));
    };

    const initialDelay = scaleTourMs(frameIdxRef.current === 0 ? 480 : 60);
    timerRef.current = window.setTimeout(tick, initialDelay);

    return clearScheduledFrame;
  }, [isPlaying, runEpoch, appRef, frames, clearScheduledFrame, hideCursorAndCaret]);

  const yieldToVisitor = useCallback(() => {
    clearScheduledFrame();
    hideCursorAndCaret();
    useDedicatedTabRef.current = true;
    setIsPlaying(false);
  }, [clearScheduledFrame, hideCursorAndCaret]);

  const togglePlayPause = useCallback(() => {
    if (isPlaying) {
      clearScheduledFrame();
      hideCursorAndCaret();
      setIsPlaying(false);
      return;
    }
    if (frameIdxRef.current >= frames.length || isFinished) {
      frameIdxRef.current = 0;
      sheetPreparedRef.current = false;
      setIsFinished(false);
    }
    setIsPlaying(true);
  }, [isPlaying, isFinished, frames.length, clearScheduledFrame, hideCursorAndCaret]);

  const replayFromStart = useCallback(() => {
    clearScheduledFrame();
    frameIdxRef.current = 0;
    sheetPreparedRef.current = false;
    setIsFinished(false);
    setRunEpoch((n) => n + 1);
    setIsPlaying(true);
  }, [clearScheduledFrame]);

  return {
    isPlaying,
    isFinished,
    cursor,
    togglePlayPause,
    replayFromStart,
    yieldToVisitor,
  };
}
