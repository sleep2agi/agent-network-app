import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, type GestureResponderEvent, type ScrollView, type View } from 'react-native';
import { pinchPair, wheelZoomFactor, zoomScrollOffset, type StudioPoint, type StudioPinch } from './studio-zoom';

interface Size { width: number; height: number }

/** Coordinates inside the drawing viewport, excluding the toolbar and the stage padding.
 * ScrollViews own panning. A change of scale repositions both axes after native layout. */
export function useStudioZoom(view: Size, drawing: Size, initial: number, padding: number, minimum = 0) {
  const vertical = useRef<ScrollView>(null);
  const horizontal = useRef<ScrollView>(null);
  const surface = useRef<View>(null);
  const offset = useRef({ x: 0, y: 0 });
  const pending = useRef<StudioPoint | null>(null);
  const [manual, setManual] = useState<number | null>(null);
  const scale = manual ?? initial;
  const target = useRef(scale);
  const width = Math.max(1, view.width - padding * 2);
  const height = Math.max(1, view.height - 54);
  const fit = Math.max(.05, minimum, Math.min(1.15, width / drawing.width, height / drawing.height));
  const min = Math.max(minimum, Math.min(.6, fit)), max = 2.5;
  const center = { x: width / 2 + padding, y: height / 2 + 10 };
  const zoom = useCallback((scaleTo: number, from: StudioPoint, to: StudioPoint = from) => {
    const next = Math.min(max, Math.max(min, scaleTo));
    const prev = target.current;
    if (prev === next && from === to) return;
    const { x, y } = pending.current ?? offset.current;
    const position = {
      x: zoomScrollOffset(drawing.width, width, prev, next, x, from.x - padding, to.x - padding),
      y: zoomScrollOffset(drawing.height, height, prev, next, y, from.y - 10, to.y - 10),
    };
    if (prev === next && !pending.current) {
      horizontal.current?.scrollTo({ x: position.x, animated: false });
      vertical.current?.scrollTo({ y: position.y, animated: false });
      return;
    }
    target.current = next;
    pending.current = position;
    setManual(next);
  }, [min, padding, width, height, drawing.width, drawing.height]);
  useLayoutEffect(() => {
    target.current = scale;
    if (!pending.current) return;
    const { x, y } = pending.current;
    pending.current = null;
    offset.current = { x, y };
    horizontal.current?.scrollTo({ x, animated: false });
    vertical.current?.scrollTo({ y, animated: false });
  }, [scale]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = surface.current as unknown as HTMLElement | null;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      // Leave two-axis trackpad scrolling and Shift-pan alone.
      if (!e.ctrlKey && (e.shiftKey || e.deltaX || (e.deltaMode === 0 && Math.abs(e.deltaY) < 50))) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoom(target.current * wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey),
        { x: e.clientX - rect.left, y: e.clientY - rect.top });
    };
    let pinch: StudioPinch | null = null;
    const touch = (e: TouchEvent) => {
      if (e.touches.length !== 2) { pinch = null; return; }
      if (e.cancelable) e.preventDefault();
      const rect = el.getBoundingClientRect();
      const at = (t: Touch) => ({ x: t.clientX - rect.left, y: t.clientY - rect.top });
      const next = pinchPair(at(e.touches[0]), at(e.touches[1]));
      if (pinch) zoom(target.current * next.distance / pinch.distance, pinch.center, next.center);
      pinch = next;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    const names = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;
    for (const name of names) el.addEventListener(name, touch, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      for (const name of names) el.removeEventListener(name, touch);
    };
  }, [zoom]);
  const fingers = useRef<StudioPinch | null>(null);
  const origin = useRef<StudioPoint>({ x: 0, y: 0 });
  const capture = (event: GestureResponderEvent) => event.nativeEvent.touches.length === 2;
  const nativePinch = (event: GestureResponderEvent) => {
    const [a, b] = event.nativeEvent.touches;
    if (!a || !b) { fingers.current = null; return; }
    const pair = pinchPair({ x: a.pageX, y: a.pageY }, { x: b.pageX, y: b.pageY });
    const last = fingers.current;
    if (last) {
      const local = ({ x, y }: StudioPoint) => ({ x: x - origin.current.x, y: y - origin.current.y });
      zoom(target.current * pair.distance / last.distance, local(last.center), local(pair.center));
    }
    fingers.current = pair;
  };
  const stop = () => { fingers.current = null; };
  const native = Platform.OS === 'web' ? {} : {
    onStartShouldSetResponderCapture: capture, onMoveShouldSetResponderCapture: capture,
    onResponderGrant: (event: GestureResponderEvent) => {
      stop();
      surface.current?.measure((_x, _y, _w, _h, x, y) => { origin.current = { x, y }; });
      nativePinch(event);
    },
    onResponderMove: nativePinch, onResponderRelease: stop, onResponderTerminate: stop,
  };
  const step = (factor: number) => zoom(target.current * factor, center);
  return { surface, horizontal, vertical, offset, scale, min, max, step, native, fit: () => zoom(fit, center) };
}
