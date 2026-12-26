// #6850 (parent #6849) — Pure portrait & stage sizing helper for AgentCallFullscreen.
// Keeps the breathing portrait generous during idle/normal talk while compacting it on short
// or confirm-review viewports so pending transcripts scroll cleanly above the pinned action bar.
import type { CallQueueLayoutMode } from './call-task-queue';

export interface CallStagePortraitInput {
  portraitSize: number;
  availableHeight: number;
  queueLayout: CallQueueLayoutMode;
  sideActions: boolean;
  hasConfirmOverlay: boolean;
  ready: boolean;
  wantsVideo: boolean;
  hold: boolean;
  isLive: boolean;
  landscape: boolean;
  tightSummary: boolean;
  hasDetail: boolean;
}

export function computeCallStagePortraitSize(input: CallStagePortraitInput): number {
  const {
    portraitSize,
    availableHeight,
    queueLayout,
    sideActions,
    hasConfirmOverlay,
    ready,
    wantsVideo,
    hold,
    isLive,
    landscape,
    tightSummary,
    hasDetail,
  } = input;

  if (queueLayout === 'split_board') {
    if (hasConfirmOverlay && availableHeight < 640) {
      return Math.max(76, Math.min(portraitSize, Math.round(availableHeight * 0.16), 112));
    }
    return Math.min(portraitSize, 200);
  }
  if (sideActions && hasConfirmOverlay) return 86;
  if (ready) {
    return Math.max(74, Math.min(wantsVideo ? 176 : portraitSize, availableHeight - (wantsVideo ? 450 : 398)));
  }
  if (hasConfirmOverlay) {
    if (availableHeight < 640) {
      return Math.max(76, Math.min(portraitSize, Math.round(availableHeight * 0.16), 112));
    }
    if (availableHeight < 820) {
      return Math.max(84, Math.min(portraitSize, Math.round(availableHeight * 0.2), 148));
    }
    return Math.min(portraitSize, 180);
  }
  if (hold && isLive && !landscape) {
    return Math.min(portraitSize, Math.max(74, availableHeight - 412));
  }
  if (tightSummary) {
    return Math.min(portraitSize, Math.max(82, availableHeight - (hasDetail ? 506 : 480)));
  }
  return portraitSize;
}
