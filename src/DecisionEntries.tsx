// Keep the normal composer, board and provider screen independent of plugin
// UI and its native modules. A missing or failed extension cannot block them.
import { Component, lazy, Suspense, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react';
import type { HubConfig } from './api';
import { currentDecisions, decisionSession, subscribeDecisions } from './decision-plugin';

const Action = lazy(() => import('./DecisionAction'));
const Panel = lazy(() => import('./DecisionPluginPanel'));

class OptionalEntry extends Component<{ children: ReactNode }> {
  state = { unavailable: false };
  static getDerivedStateFromError() { return { unavailable: true }; }
  render() {
    return this.state.unavailable ? null : <Suspense fallback={null}>{this.props.children}</Suspense>;
  }
}

export function useDecisionPlugin(cfg: HubConfig) {
  return useSyncExternalStore(subscribeDecisions, () => currentDecisions(cfg), () => null);
}

export function DecisionAction(props: ComponentProps<typeof Action>) {
  return <OptionalEntry><Action {...props} /></OptionalEntry>;
}

export function DecisionPluginPanel({ cfg }: { cfg: HubConfig }) {
  const session = useSyncExternalStore(subscribeDecisions, () => decisionSession(cfg), () => null);
  if (!session?.admin) return null;
  return <OptionalEntry><Panel cfg={cfg} revision={session.revision} /></OptionalEntry>;
}
