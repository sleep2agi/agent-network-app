import { useStudioPalette } from './studio-appearance';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { Circle, G, Path } from 'react-native-svg';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { StudioExternalSnapshot } from './studio-model';
import { buildStudioHandoffFeed } from './studio-hud-board-model';
import { newTransfers, transferPoint, type Transfer, type TransferRoute } from './studio-live-transfers';

const duration = 2400;

// Keep animation state inside the SVG overlay. A moving highlight should
// never relayout the graph, change the selection or start another poll.
export function StudioTransferLights({ routes, events, external }: {
  routes: readonly TransferRoute[];
  events: readonly OrgLiveFlowEvent[];
  external?: StudioExternalSnapshot | null;
}) {
  const P = useStudioPalette();
  const feed = useMemo(() => buildStudioHandoffFeed({ liveFlowEvents: events, externalSnapshot: external, limit: 48 }),
    [events, external]);
  const seen = useRef(new Map<string, number>());
  const first = useRef(true);
  const [batch, setBatch] = useState<Transfer[]>([]);
  const [time, setTime] = useState(0);

  useEffect(() => {
    const next = newTransfers(feed, routes, seen.current, Date.now(), first.current);
    first.current = false;
    setBatch(previous => {
      if (next.length) return next;
      // Never retain a path through a resize, a scope switch or loss of visibility.
      return previous.length && previous.some(t => !routes.some(r => r.pathD === t.path) ||
        !feed.some(e => JSON.stringify([e.id, e.phase]) === t.key)) ? [] : previous;
    });
    if (next.length) setTime(0);
  }, [feed, routes]);

  useEffect(() => {
    if (!batch.length) return;
    let raf = 0, cancelled = false;
    const media = Platform.OS === 'web' && typeof window !== 'undefined'
      ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : undefined;
    const end = () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      setBatch([]);
    };
    const start = Date.now();
    let last = 0;
    function draw() {
      if (cancelled) return;
      const elapsed = Date.now() - start;
      if (elapsed >= duration || media?.matches ||
          (typeof document !== 'undefined' && document.hidden) || AppState.currentState === 'background') {
        end();
        return;
      }
      if (elapsed - last >= 32) {
        last = elapsed;
        setTime(elapsed / duration);
      }
      raf = requestAnimationFrame(draw);
    }
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', v => { if (v) end(); });
    AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
      if (!cancelled) { if (reduced) end(); else draw(); }
    }).catch(() => { if (!cancelled) end(); });
    return () => { cancelled = true; cancelAnimationFrame(raf); motion?.remove?.(); };
  }, [batch]);

  if (!batch.length || time === 0) return null;
  const t = Math.min(time / 0.79, 1);
  return <G pointerEvents="none">
    {batch.map(({ points, phase, key, path }) => {
      const color = phase === 'delivery' ? P.amber : phase === 'reply' ? P.emerald : P.cyan;
      const tip = transferPoint(points, t);
      return <G key={key} testID={`studio-transfer-${phase}`} opacity={Math.min(1, time * 12, (1 - time) * 5)}>
        <Path d={path} fill="none" stroke={color} strokeOpacity={0.46} strokeWidth={1.8} />
        {[5, 4, 3, 2, 1].map(i => {
          const pt = transferPoint(points, t - 0.021 * i);
          return <Circle key={i} cx={pt.x} cy={pt.y} r={3.9 - i * 0.43} fill={color} opacity={1 - i * 0.16} />;
        })}
        <Circle cx={tip.x} cy={tip.y} r={8 + Math.max(0, time - 0.79) * 54} fill={color} fillOpacity={0.28} />
        <Circle cx={tip.x} cy={tip.y} r={3.4} fill={P.textBright} stroke={color} strokeWidth={1.5} />
      </G>;
    })}
  </G>;
}
