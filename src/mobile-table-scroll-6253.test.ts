// #6253 — Native mobile (iOS/Android) wide Markdown table horizontal scrolling regression tests:
// 1. Platform scroll config (iOS/Android/Web × scrollable/non-scrollable × light/dark)
// 2. Responder isolation props placed INSIDE <ScrollView horizontal> (never on an ancestor)
// 3. EdgeSwipeBack temporary block/release/unmount zero-leak lifecycle + live store integration
// 4. Real Yoga layout constraint check on wide financial/reconciliation table inside chat bubble
// 5. Static wiring guards on MarkdownMessage.tsx, EdgeSwipeBack.tsx, and ChatScreen.tsx
import fs from 'node:fs';
import path from 'node:path';
import Yoga, { Align, Direction, Edge, FlexDirection, Overflow } from 'yoga-layout';
import {
  computeScrollHintState,
  createTableEdgeSwipeGuard,
  nativeTableGridResponderProps,
  planTableLayout,
  resolveTableScrollConfig,
} from './table-layout';
import {
  __resetEdgeSwipeStoreForTest,
  getEdgeSwipeOverlaySnapshot,
  registerEdgeSwipeBlock,
} from './edge-swipe-back-store';
import { isEdgeSwipeBackEligible, shouldCaptureEdgeSwipe } from './edge-swipe-back-model';

let p = 0;
let t = 0;
const ck = (name: string, cond: boolean, detail = '') => {
  t++;
  if (cond) {
    p++;
    console.log('✅', name);
  } else {
    console.log('❌', name, detail);
  }
};

// ── 1. Platform ScrollView policy ───────────────────────────────────────────────────────────────
{
  const iosDark = resolveTableScrollConfig({ platform: 'ios', scrollable: true, themeMode: 'dark' });
  const iosLight = resolveTableScrollConfig({ platform: 'ios', scrollable: true, themeMode: 'light' });
  const iosFlex = resolveTableScrollConfig({ platform: 'ios', scrollable: false, themeMode: 'light' });
  const androidWide = resolveTableScrollConfig({ platform: 'android', scrollable: true, themeMode: 'light' });
  const webWide = resolveTableScrollConfig({ platform: 'web', scrollable: true, themeMode: 'light' });

  ck('iOS wide table enables touch isolation, native indicator, mount flash, theme-synced ink, and EdgeSwipe guard',
    iosDark.isolateNativeTouch === true
    && iosDark.showsHorizontalScrollIndicator === true
    && iosDark.persistentScrollbar === false
    && iosDark.flashIndicatorsOnMount === true
    && iosDark.indicatorStyle === 'white'
    && iosLight.indicatorStyle === 'black'
    && iosDark.guardEdgeSwipe === true
    && iosDark.canCancelContentTouches === true
    && iosDark.keyboardShouldPersistTaps === 'handled',
    JSON.stringify({ iosDark, iosLight }));

  ck('Android wide table enables touch isolation, visible persistent scrollbar, and skips iOS mount flash',
    androidWide.isolateNativeTouch === true
    && androidWide.showsHorizontalScrollIndicator === true
    && androidWide.persistentScrollbar === true
    && androidWide.flashIndicatorsOnMount === false
    && androidWide.guardEdgeSwipe === true,
    JSON.stringify(androidWide));

  ck('Web wide table keeps zero native touch-responder/EdgeSwipe/scrollbar side effects',
    webWide.isolateNativeTouch === false
    && webWide.showsHorizontalScrollIndicator === false
    && webWide.persistentScrollbar === false
    && webWide.flashIndicatorsOnMount === false
    && webWide.guardEdgeSwipe === false,
    JSON.stringify(webWide));

  ck('Non-scrollable (grid-flex) tables on iOS do NOT isolate touch or block EdgeSwipe (bubble long-press preserved)',
    iosFlex.isolateNativeTouch === false
    && iosFlex.showsHorizontalScrollIndicator === false
    && iosFlex.flashIndicatorsOnMount === false
    && iosFlex.guardEdgeSwipe === false,
    JSON.stringify(iosFlex));
}

// ── 2. Responder isolation props (descendant inside ScrollView) ─────────────────────────────────
{
  const off = nativeTableGridResponderProps(false);
  const on = nativeTableGridResponderProps(true);
  ck('disabled responder props return empty object (zero overhead on Web / grid-flex)',
    Object.keys(off).length === 0,
    JSON.stringify(off));
  ck('enabled responder props set collapsable=false, claim touchStart, and allow ScrollView/FlatList termination',
    on.collapsable === false
    && typeof on.onStartShouldSetResponder === 'function'
    && on.onStartShouldSetResponder() === true
    && typeof on.onResponderTerminationRequest === 'function'
    && on.onResponderTerminationRequest() === true,
    JSON.stringify(Object.keys(on)));
}

// ── 3. EdgeSwipeBack temporary block lifecycle & zero-leak verification ─────────────────────────
{
  __resetEdgeSwipeStoreForTest();
  let registerCalls = 0;
  let releaseCalls = 0;
  const trackedRegister = () => {
    registerCalls++;
    const release = registerEdgeSwipeBlock();
    return () => {
      releaseCalls++;
      release();
    };
  };

  const guard = createTableEdgeSwipeGuard(trackedRegister, true);

  // 3a. Simple tap without drag
  guard.onTouchStart();
  const blockedOnTouch = guard.isBlocked() && getEdgeSwipeOverlaySnapshot().blocked === true;
  const edgeBlockedImmediately = !shouldCaptureEdgeSwipe({
    eligible: isEdgeSwipeBackEligible({ platform: 'ios', layout: 'phone', canGoBack: true, blocked: false })
      && !getEdgeSwipeOverlaySnapshot().blocked,
    x0: 8,
    dx: 30,
    dy: 0,
    numberActiveTouches: 1,
  });
  guard.onTouchEnd();
  const unblockedAfterTap = !guard.isBlocked() && getEdgeSwipeOverlaySnapshot().blocked === false;
  ck('tap on wide table blocks EdgeSwipe immediately on touchStart and releases on touchEnd',
    blockedOnTouch && edgeBlockedImmediately && unblockedAfterTap && registerCalls === 1 && releaseCalls === 1,
    JSON.stringify({ blockedOnTouch, edgeBlockedImmediately, unblockedAfterTap, registerCalls, releaseCalls }));

  // 3b. Horizontal drag: onTouchCancel during active native drag MUST keep block until onScrollEndDrag
  guard.onTouchStart();
  guard.onScrollBeginDrag(); // idempotent: must NOT double-register
  const stillSingleRegister = registerCalls === 2 && releaseCalls === 1;
  guard.onTouchCancel(); // UIScrollView cancels content touches when pan begins
  const staysBlockedDuringDrag = guard.isBlocked() && getEdgeSwipeOverlaySnapshot().blocked === true;
  guard.onScrollEndDrag();
  const releasedOnDragEnd = !guard.isBlocked() && getEdgeSwipeOverlaySnapshot().blocked === false;
  guard.onMomentumScrollEnd(); // idempotent no-op
  ck('horizontal drag keeps EdgeSwipe blocked through touchCancel and releases cleanly on scrollEndDrag',
    stillSingleRegister && staysBlockedDuringDrag && releasedOnDragEnd && registerCalls === 2 && releaseCalls === 2,
    JSON.stringify({ stillSingleRegister, staysBlockedDuringDrag, releasedOnDragEnd, registerCalls, releaseCalls }));

  // 3c. Vertical scroll steal: touchStart -> touchCancel (NO scrollBeginDrag) must release immediately
  guard.onTouchStart();
  const blockedBeforeVertical = guard.isBlocked();
  guard.onTouchCancel();
  const releasedOnVerticalSteal = !guard.isBlocked() && getEdgeSwipeOverlaySnapshot().blocked === false;
  ck('vertical FlatList touch cancel without horizontal drag releases EdgeSwipe immediately',
    blockedBeforeVertical && releasedOnVerticalSteal && registerCalls === 3 && releaseCalls === 3,
    JSON.stringify({ blockedBeforeVertical, releasedOnVerticalSteal, registerCalls, releaseCalls }));

  // 3d. Unmount / setEnabled(false) mid-drag must never leak, and must not disturb unrelated modal blocks
  const unrelatedModalRelease = registerEdgeSwipeBlock();
  guard.onTouchStart();
  guard.onScrollBeginDrag();
  guard.setEnabled(false); // React effect cleanup on unmount or scrollable->false
  const guardReleasedButModalKept = !guard.isBlocked() && getEdgeSwipeOverlaySnapshot().blocked === true;
  // Re-enable (React StrictMode remount) works cleanly
  guard.setEnabled(true);
  guard.onTouchStart();
  const remountWorks = guard.isBlocked();
  guard.dispose();
  const disposedClean = !guard.isBlocked() && getEdgeSwipeOverlaySnapshot().blocked === true;
  unrelatedModalRelease();
  const allClear = getEdgeSwipeOverlaySnapshot().blocked === false;
  ck('unmount/disable/StrictMode cleanup leaks zero blocks and preserves unrelated overlay blocks',
    guardReleasedButModalKept && remountWorks && disposedClean && allClear && registerCalls === 5 && releaseCalls === 5,
    JSON.stringify({ guardReleasedButModalKept, remountWorks, disposedClean, allClear, registerCalls, releaseCalls }));

  // 3e. Disabled guard ignores touch/drag events
  guard.onTouchStart();
  guard.onScrollBeginDrag();
  ck('disabled/disposed guard ignores further touch/drag events',
    !guard.isBlocked() && getEdgeSwipeOverlaySnapshot().blocked === false && registerCalls === 5,
    JSON.stringify({ blocked: guard.isBlocked(), registerCalls }));

  __resetEdgeSwipeStoreForTest();
}

// ── 4. Real Yoga geometry check for wide financial table (admin 11889.jpg repro) ────────────────
{
  const WIDE_REIMBURSE_TABLE = [
    ['账号', '日期', '控制项', '币种', '报销金额', '状态说明'],
    ['主微软报销欧', '2026-12-14', '月度云账单核对', 'EUR', '1,280.50', '已复核待财务打款'],
    ['主微软报销美', '2026-12-14', 'OpenAI 额度结算', 'USD', '845.00', '发票齐全待确认'],
  ];

  for (const phoneW of [320, 390, 430]) {
    const bubbleInnerW = Math.max(180, Math.min(704, phoneW - 76) - 32);
    const plan = planTableLayout(WIDE_REIMBURSE_TABLE, {
      contentWidth: bubbleInnerW,
      compact: true,
      fontScale: 1,
      borderWidth: 1,
    });

    const bubble = Yoga.Node.create();
    bubble.setAlignSelf(Align.FlexStart);
    bubble.setMaxWidth(bubbleInnerW + 32);
    bubble.setPadding(Edge.Horizontal, 16);
    bubble.setPadding(Edge.Vertical, 12);

    const table = Yoga.Node.create();
    table.setWidth(bubbleInnerW);
    table.setMaxWidthPercent(100);
    table.setBorder(Edge.All, 1);
    table.setOverflow(Overflow.Hidden);

    const scrollView = Yoga.Node.create();
    scrollView.setFlexDirection(FlexDirection.Row);
    scrollView.setOverflow(Overflow.Scroll);
    scrollView.setWidthPercent(100);
    scrollView.setMaxWidthPercent(100);
    scrollView.setFlexGrow(0);
    scrollView.setFlexShrink(0);

    const contentContainer = Yoga.Node.create();
    contentContainer.setFlexDirection(FlexDirection.Row);
    contentContainer.setWidth(plan.totalWidth);
    contentContainer.setFlexGrow(0);
    contentContainer.setFlexShrink(0);

    const grid = Yoga.Node.create();
    grid.setWidth(plan.totalWidth);
    grid.setHeight(156);

    contentContainer.insertChild(grid, 0);
    scrollView.insertChild(contentContainer, 0);
    table.insertChild(scrollView, 0);
    bubble.insertChild(table, 0);
    bubble.calculateLayout(phoneW, undefined, Direction.LTR);

    const tableW = table.getComputedWidth();
    const svW = scrollView.getComputedWidth();
    const svH = scrollView.getComputedHeight();
    const ccW = contentContainer.getComputedWidth();
    const hint = computeScrollHintState(0, ccW, svW);

    ck(`Yoga ${phoneW}px phone wide table: ScrollView viewport (${svW}px) < content (${ccW}px), maxScrollX=${hint.maxScrollX}px, height=${svH}px`,
      plan.mode === 'grid-scroll'
      && tableW === bubbleInnerW
      && svW === bubbleInnerW - 2
      && ccW === plan.totalWidth
      && ccW > svW + 40
      && svH === 156
      && hint.overflow
      && !hint.canScrollLeft
      && hint.canScrollRight,
      JSON.stringify({ mode: plan.mode, bubbleInnerW, tableW, svW, ccW, svH, hint }));

    bubble.freeRecursive();
  }
}

// ── 5. Static wiring guards on MarkdownMessage.tsx, EdgeSwipeBack.tsx, and ChatScreen.tsx ───────
{
  const md = fs.readFileSync(path.join(__dirname, 'MarkdownMessage.tsx'), 'utf8').replace(/\r\n?/g, '\n');
  const edge = fs.readFileSync(path.join(__dirname, 'EdgeSwipeBack.tsx'), 'utf8').replace(/\r\n?/g, '\n');
  const chat = fs.readFileSync(path.join(__dirname, 'ChatScreen.tsx'), 'utf8').replace(/\r\n?/g, '\n');

  const gridTagMatch = md.match(/<View\n\s+\{\.\.\.webTableRole\}\n\s+testID="markdown-table-grid"[\s\S]*?\n\s+>/);
  const outerTableTagMatch = md.match(/<View\n\s+ref=\{tableRef\}\n\s+testID="markdown-table"[\s\S]*?\n\s+>/);
  ck('responder isolation ({...gridResponderProps}) is attached INSIDE ScrollView on markdown-table-grid, NEVER on outer markdown-table ancestor',
    !!gridTagMatch && gridTagMatch[0].includes('{...gridResponderProps}')
    && !!outerTableTagMatch && !outerTableTagMatch[0].includes('gridResponderProps')
    && !outerTableTagMatch[0].includes('onStartShouldSetResponder'),
    JSON.stringify({ hasGrid: !!gridTagMatch, hasOuter: !!outerTableTagMatch }));

  ck('TableBlock wires resolveTableScrollConfig, nativeTableGridResponderProps, createTableEdgeSwipeGuard, and registerEdgeSwipeBlock',
    md.includes('resolveTableScrollConfig(')
    && md.includes('nativeTableGridResponderProps(')
    && md.includes('createTableEdgeSwipeGuard(registerEdgeSwipeBlock')
    && md.includes('guard.setEnabled(false)'),
    'missing helper wiring in MarkdownMessage.tsx');

  ck('ScrollView specifies explicit width: 100%, contentContainer flexShrink: 0, indicators, canCancelContentTouches, keyboardShouldPersistTaps, and EdgeSwipe lifecycle hooks',
    md.includes("tableScroll: { width: '100%', maxWidth: '100%', flexGrow: 0, flexShrink: 0 }")
    && md.includes('contentContainerStyle={{ width: plan.totalWidth, flexGrow: 0, flexShrink: 0 }}')
    && md.includes('canCancelContentTouches={scrollConfig.canCancelContentTouches}')
    && md.includes('keyboardShouldPersistTaps={scrollConfig.keyboardShouldPersistTaps}')
    && md.includes('showsHorizontalScrollIndicator={scrollConfig.showsHorizontalScrollIndicator}')
    && md.includes('persistentScrollbar={scrollConfig.persistentScrollbar}')
    && md.includes('indicatorStyle={scrollConfig.indicatorStyle}')
    && md.includes('onTouchStart={scrollConfig.guardEdgeSwipe')
    && md.includes('onScrollBeginDrag={scrollConfig.guardEdgeSwipe')
    && md.includes('onScrollEndDrag={scrollConfig.guardEdgeSwipe')
    && md.includes('onMomentumScrollEnd={scrollConfig.guardEdgeSwipe'),
    'missing ScrollView props in MarkdownMessage.tsx');

  ck('EdgeSwipeBack checks !getEdgeSwipeOverlaySnapshot().blocked synchronously during onMoveShouldSetPanResponderCapture',
    edge.includes('live.current.eligible && !getEdgeSwipeOverlaySnapshot().blocked'),
    'missing synchronous blocked check in EdgeSwipeBack.tsx');

  ck('ChatScreen preserves bubble onLongPress handlers on sent/foreign/reply Pressable wrappers',
    (chat.match(/onLongPress=\{pointer \? undefined : \(\) => openSelect\(/g) ?? []).length === 3,
    `count=${(chat.match(/onLongPress=\{pointer \? undefined : \(\) => openSelect\(/g) ?? []).length}`);
}

console.log(`\n${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
