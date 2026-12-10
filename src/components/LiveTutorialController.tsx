import { forwardRef, RefObject, useEffect, useImperativeHandle } from 'react';
import type { AppHandle } from '../App';
import { useLiveTutorial } from '../hooks/useLiveTutorial';
import { TutorialCursor } from './TutorialCursor';

export interface LiveTutorialControllerHandle {
  yieldToVisitor: () => void;
  togglePlayPause: () => void;
  replayFromStart: () => void;
}

export interface LiveTutorialStatus {
  isPlaying: boolean;
  isFinished: boolean;
}

interface LiveTutorialControllerProps {
  appRef: RefObject<AppHandle | null>;
  scopeRef: RefObject<HTMLElement | null>;
  isAppMode: boolean;
  onStatusChange: (status: LiveTutorialStatus) => void;
}

const LiveTutorialController = forwardRef<
  LiveTutorialControllerHandle,
  LiveTutorialControllerProps
>(({ appRef, scopeRef, isAppMode, onStatusChange }, ref) => {
  const tutorial = useLiveTutorial(appRef, isAppMode);

  useImperativeHandle(
    ref,
    () => ({
      yieldToVisitor: tutorial.yieldToVisitor,
      togglePlayPause: tutorial.togglePlayPause,
      replayFromStart: tutorial.replayFromStart,
    }),
    [tutorial.yieldToVisitor, tutorial.togglePlayPause, tutorial.replayFromStart]
  );

  useEffect(() => {
    onStatusChange({
      isPlaying: tutorial.isPlaying,
      isFinished: tutorial.isFinished,
    });
  }, [tutorial.isPlaying, tutorial.isFinished, onStatusChange]);

  return <TutorialCursor cursor={tutorial.cursor} scopeRef={scopeRef} />;
});

LiveTutorialController.displayName = 'LiveTutorialController';

export default LiveTutorialController;
