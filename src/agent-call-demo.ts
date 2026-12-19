// Reserve header space before deciding which quota and context badges fit.
// Detached windows use an icon so they keep their draggable titlebar.
export function callEntryLayout(desktop: boolean, popout: boolean, width: number, gap: number, labelWidth: number) {
  const labeled = desktop && !popout && width >= 740 + labelWidth + gap;
  const button = desktop ? (labeled ? labelWidth : 36) : 0;
  return { labeled, button, remaining: desktop ? Math.max(1, width - button - gap) : width };
}

// Only example turns. No chat history, recorder, network or task callbacks.
export type DemoPhase = 'connecting' | 'listening' | 'asking' | 'thinking' | 'speaking';
export type DemoState = { phase: DemoPhase; muted: boolean; followUp: boolean };
export const initialCall: DemoState = { phase: 'connecting', muted: false, followUp: false };
export const phaseDelay: Record<DemoPhase, number> = {
  connecting: 900, listening: 0, asking: 2100, thinking: 1350, speaking: 5200,
};

type DemoEvent = 'mute' | 'talk' | { elapsed: DemoPhase };

export function callStep(state: DemoState, event: DemoEvent): DemoState {
  const { phase, muted, followUp } = state;
  if (event === 'mute') {
    // Muting cancels your unfinished question, not the other speaker.
    return { ...state, phase: phase === 'asking' ? 'listening' : phase, muted: !muted };
  }
  if (event === 'talk') {
    if (muted || phase === 'connecting' || phase === 'asking') return state;
    // A tap during a reply cuts it short and immediately starts the next turn.
    return { ...state, phase: 'asking', followUp: phase === 'listening' ? followUp : !followUp };
  }
  if (event.elapsed !== phase) return state;
  switch (phase) {
    case 'connecting': return { ...state, phase: 'listening' };
    case 'listening': return state;
    case 'asking': return { ...state, phase: 'thinking' };
    case 'thinking': return { ...state, phase: 'speaking' };
    case 'speaking': return { ...state, phase: 'listening', followUp: !followUp };
  }
}

export function callView({ phase, muted, followUp }: DemoState) {
  const quiet = muted && phase === 'listening';
  const interrupt = phase === 'speaking' || phase === 'thinking';
  const caption = quiet ? 'muteHint'
    : phase === 'speaking' ? (followUp ? 'nextAnswer' : 'answer')
    : phase === 'thinking' || phase === 'asking' ? (followUp ? 'nextQuestion' : 'question')
    : phase === 'connecting' ? null
    : followUp ? 'more' : 'hello';
  return {
    status: quiet ? 'muted' : phase,
    action: interrupt ? 'interrupt' : followUp ? 'followUp' : 'ask',
    canTalk: !muted && phase !== 'connecting' && phase !== 'asking',
    caption,
  };
}
