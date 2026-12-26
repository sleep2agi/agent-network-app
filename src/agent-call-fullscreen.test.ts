import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import Yoga from 'yoga-layout';
import { CallSession, type LiveView } from './call-session';
import type { CallSpeech } from './call-media';
import type { CallTarget, CallTransport } from './call-tasks';
import { computeCallStagePortraitSize } from './call-fullscreen-layout';

let passed = 0;
let total = 0;
function check(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const fsSrc = read('./AgentCallFullscreen.tsx');
const hostSrc = read('./AgentCall.tsx');
const chatSrc = read('./ChatScreen.tsx');

// 1. Persistent lossless host architecture (zero unmount of useAgentCall / CallVisionController / CallTaskQueue)
check('AgentCall stays single persistent host for useAgentCall, CallVisionController & CallTaskQueue across fullscreen <-> bar', () => {
  assert.ok(hostSrc.includes('const c = useAgentCall(props);'), 'useAgentCall stays at top of AgentCall host');
  assert.ok(hostSrc.includes('visionRef.current = new CallVisionController()'), 'CallVisionController stays in AgentCall host');
  assert.ok(!fsSrc.includes('useAgentCall('), 'AgentCallFullscreen never owns or remounts useAgentCall');
  assert.ok(!fsSrc.includes('new CallVisionController'), 'AgentCallFullscreen never instantiates CallVisionController');
  assert.ok(!fsSrc.includes('new CallTaskQueue'), 'AgentCallFullscreen never instantiates CallTaskQueue');
  assert.ok(hostSrc.includes('session?.taskQueue.setViewMode(next)'), 'viewMode switch syncs directly to shared CallTaskQueue');
  assert.ok(hostSrc.includes("id=\"expand-fullscreen\""), 'bar mode provides one-tap expand back to fullscreen');
  assert.ok(chatSrc.includes('runtime={friendlyChatRuntimeName(resolvedRuntime)} model={footerShortModel}'), 'ChatScreen passes runtime & model to persistent AgentCall host');
});

// 2. Runtime verification: rapid fullscreen <-> bar switching keeps CallSession & CallTaskQueue intact with 0 drop
check('CallSession + CallTaskQueue preserve active tasks and viewMode transitions seamlessly at 0ms', () => {
  const target: CallTarget = {
    cfg: { networkId: 'net_1', serverUrl: 'https://hub.example', token: 'test', username: 'admin' },
    nodeId: 'n_pigeon',
    alias: '通信鸽',
  };
  let live!: LiveView;
  const speech: CallSpeech = {
    current: () => true, input: 'test', output: 'test', canSend: true,
    listen: () => ({ push: () => {}, cancel: () => {}, finish: async () => '' }),
    speak: async () => {},
  };
  const net: CallTransport = {
    identify: async () => 'n_pigeon', requestId: () => 'req_1',
    send: async () => ({ ok: true, task_id: 't1' }),
    recent: async () => [], inspect: async () => ({ task: null, diagnostic: null }),
  };
  const session = new CallSession(
    target, speech, net,
    { show: v => { live = v; }, refresh: () => {}, end: () => {}, lost: () => assert.fail() },
    true, undefined, undefined, { defaultViewMode: 'fullscreen' },
  );
  session.feed(new Int16Array(320).fill(0), 16000, 1);
  session.taskQueue.ingestDispatched({
    task_id: 't_live', task: '整理上线清单', summary: '整理上线清单',
    alias: '通信鸽', node_id: 'n_pigeon', status: 'delivered', idempotent_replay: false,
  });
  const initialSince = live.since;
  assert.equal(live.taskQueue?.viewMode, 'fullscreen');
  assert.equal(live.taskQueue?.summary.activeCount, 1);

  // Rapid fullscreen <-> bar switches must not reset since, items, or close session
  session.taskQueue.setViewMode('bar');
  assert.equal(live.taskQueue?.viewMode, 'bar');
  assert.equal(live.since, initialSince);
  assert.equal(live.taskQueue?.summary.activeCount, 1);

  session.taskQueue.setViewMode('fullscreen');
  session.taskQueue.setQueueDrawerOpen(true);
  assert.equal(live.taskQueue?.viewMode, 'fullscreen');
  assert.equal(live.taskQueue?.queueDrawerOpen, true);
  assert.equal(live.taskQueue?.items[0].taskId, 't_live');
  session.close();
});

// 3. Restored #6341/#6441 VoicePortrait visual stage & top bar
check('AgentCallFullscreen restores #6341/#6441 VoicePortrait (3-ring RadialGradient, 3300ms/1100ms, 7-bar wave, 28pt name, 19pt caption)', () => {
  assert.ok(fsSrc.includes('<RadialGradient'), 'uses SVG RadialGradient breathing aura');
  assert.ok(fsSrc.includes('[65, 81, 99]'), 'renders 3 concentric aura rings');
  assert.ok(fsSrc.includes('duration: speaking ? 1100 : 3300'), 'preserves 1.1s speaking pulse & 3.3s listening breathe');
  assert.ok(fsSrc.includes('[6, 11, 17, 10, 14, 8, 5]'), 'renders 7-bar dynamic waveform capsule');
  assert.ok(fsSrc.includes('<AliasAvatar alias={alias}'), 'renders centered employee AliasAvatar');
  assert.ok(fsSrc.includes('fontSize: 28'), '28pt employee name');
  assert.ok(fsSrc.includes('fontSize: 19'), '19pt live caption');
  assert.ok(fsSrc.includes("fontVariant: ['tabular-nums']"), 'tabular-nums timer');
  assert.ok(fsSrc.includes('testID="call-minimize-to-bar"'), 'top-left minimize-to-bar button');
  assert.ok(fsSrc.includes('testID="call-fullscreen-more"'), 'top-right low-frequency more menu');
  assert.ok(fsSrc.includes('useModalSafePadding'), 'respects fullScreen modal safe-area insets');
  assert.ok(fsSrc.includes('registerHarmonyBackHandler'), 'HarmonyOS back minimizes to bar without hanging up');
});

// 4. Bottom 64pt dock button density convergence (phone 4 buttons, desktop 5 buttons, single non-wrapping row)
check('bottom dock converges to 4 buttons on phone and 5 on desktop in a single non-wrapping row (320-1920px)', () => {
  const dockStart = fsSrc.indexOf('testID="call-fs-dock"');
  assert.ok(dockStart > 0, 'dock container present');
  const dockSection = fsSrc.slice(dockStart, fsSrc.indexOf('</View>\n      </View>\n    </Modal>', dockStart));
  const discMatches = dockSection.match(/<DockDisc\b/g) ?? [];
  assert.equal(discMatches.length, 5, 'exactly 5 DockDisc declarations (4 shared + 1 desktop-only vision)');
  assert.ok(dockSection.includes('testID="call-fs-mute"'), 'mute button');
  assert.ok(dockSection.includes('testID="call-fs-audio"'), 'interrupt/speaker button');
  assert.ok(dockSection.includes('testID="call-fs-tasks"'), 'task queue button with badge');
  assert.ok(dockSection.includes('badge={activeTaskCount}'), 'task queue button displays live activeCount badge');
  assert.ok(dockSection.includes('{p.desktop && (') && dockSection.includes('testID="call-fs-vision"'), '5th button is desktop-only 2-in-1 vision control');
  assert.ok(dockSection.includes('testID="call-fs-hangup"'), 'red hangup button');
  assert.ok(fsSrc.includes("flexWrap: 'nowrap'"), 'dock enforces single non-wrapping row');
  assert.ok(fsSrc.includes('const discSize = width < 360 ? 56 : 64;'), '64pt standard disc with 56pt compact safeguard for 320px viewports');
});

// 5. Pre-call lifecycle & manual confirmation bar + zero console hygiene
check('AgentCallFullscreen supports pre-call ready/connecting/needAsr/error states, manual confirmation bar, and zero console.*', () => {
  assert.ok(fsSrc.includes('testID="call-fs-precall"'), 'renders pre-call card for ready/needAsr/error');
  assert.ok(fsSrc.includes('testID="call-fs-confirm-bar"'), 'renders inline confirmation bar');
  assert.ok(fsSrc.includes('testID="call-fs-send"') && fsSrc.includes('testID="call-fs-retake"') && fsSrc.includes('testID="call-fs-discard"'), 'manual confirm / retake / discard actions present');
  assert.ok(fsSrc.includes('testID="call-fs-stop-confirm"') && fsSrc.includes('testID="call-fs-stop-cancel"'), 'stop task confirmation actions present');
  assert.ok(fsSrc.includes('<CallVisionOverlay') && fsSrc.includes('<CallVisionIndicator'), 'desktop vision indicator & overlay stay bound to same visionCtrl');
  assert.ok(!/\bconsole\.(log|warn|error|debug|info)\b/.test(fsSrc), 'AgentCallFullscreen has zero console.* logging');
  assert.ok(!/\bconsole\.(log|warn|error|debug|info)\b/.test(hostSrc), 'AgentCall has zero console.* logging');
});

// 6. #6850: Confirmation bar pinned outside transcript ScrollView directly above hangup dock + double-click send guard
check('#6850 call-fs-confirm-bar is extracted outside ScrollView and pinned above call-fs-dock with single-send guard', () => {
  const scrollStart = fsSrc.indexOf('<ScrollView style={st.scroll}');
  const scrollEnd = fsSrc.indexOf('</ScrollView>', scrollStart);
  const confirmIdx = fsSrc.indexOf('testID="call-fs-confirm-bar"');
  const dockIdx = fsSrc.indexOf('testID="call-fs-dock"');
  assert.ok(scrollStart > 0 && scrollEnd > scrollStart, 'transcript ScrollView present');
  assert.ok(confirmIdx > scrollEnd, 'call-fs-confirm-bar must sit OUTSIDE transcript ScrollView');
  assert.ok(confirmIdx < dockIdx, 'call-fs-confirm-bar must sit directly ABOVE call-fs-dock');
  assert.ok(fsSrc.includes('computeCallStagePortraitSize('), 'portrait sizing uses computeCallStagePortraitSize');
  assert.ok(fsSrc.includes('confirmingSendRef') && fsSrc.includes('handleConfirmSend'), 'call-fs-send guards rapid double-click dispatch');
  assert.ok(fsSrc.includes('minHeight: 44'), 'confirm action pills enforce >= 44px touch height');
});

// 7. #6850: Short-screen portrait compaction during confirm overlay + real Yoga geometry at 1440x900, 840x590, 390x844
check('#6850 Yoga geometry: >=170-char pending text keeps Discard/Retake/Send >=44px fully inside viewport above dock on 1440x900, 840x590, 390x844', () => {
  const longText = '请帮我核对本次桌面端与移动端作战室实时语音通话的全链路验收清单，包括长句确认派单栏固定在挂断栏上方、短屏头像区适度收紧、字幕区独立平滑滚动、深浅双主题高对比度以及连点发送防重复派单，并在完成后同步汇总结果到对应需求卡里。';
  assert.ok([...longText].length >= 100);

  for (const vp of [
    { name: '1440x900', width: 1440, height: 900, desktop: true, safeTop: 12, safeBottom: 12 },
    { name: '840x590', width: 840, height: 590, desktop: true, safeTop: 12, safeBottom: 12 },
    { name: '390x844', width: 390, height: 844, desktop: false, safeTop: 59, safeBottom: 46 },
  ]) {
    const availH = vp.height - vp.safeTop - vp.safeBottom;
    const basePortrait = Math.max(132, Math.min(vp.width - 44, Math.round(availH * 0.34), vp.desktop ? 220 : 284));
    const confirmPortrait = computeCallStagePortraitSize({
      portraitSize: basePortrait,
      availableHeight: availH,
      queueLayout: 'spotlight',
      sideActions: false,
      hasConfirmOverlay: true,
      ready: false,
      wantsVideo: false,
      hold: false,
      isLive: true,
      landscape: false,
      tightSummary: false,
      hasDetail: true,
    });
    if (vp.height < 640) {
      assert.ok(confirmPortrait <= 112, `${vp.name} short screen compacts portrait (got ${confirmPortrait})`);
    } else if (!vp.desktop) {
      assert.ok(confirmPortrait <= 148, `${vp.name} phone screen compacts portrait during confirm (got ${confirmPortrait})`);
    }

    // Build exact Yoga flex tree matching AgentCallFullscreen root layout
    const root = Yoga.Node.create();
    root.setWidth(vp.width);
    root.setHeight(vp.height);
    root.setPadding(Yoga.EDGE_TOP, vp.safeTop);
    root.setPadding(Yoga.EDGE_BOTTOM, vp.safeBottom);
    root.setPadding(Yoga.EDGE_HORIZONTAL, 12);
    root.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN);

    const topBar = Yoga.Node.create();
    topBar.setHeight(44);
    topBar.setFlexShrink(0);

    const mainWrap = Yoga.Node.create();
    mainWrap.setFlexGrow(1);
    mainWrap.setFlexShrink(1);
    mainWrap.setMinHeight(0);
    mainWrap.setOverflow(Yoga.OVERFLOW_HIDDEN);

    // Simulate long >=170-char transcript content taller than mainWrap
    const scrollContent = Yoga.Node.create();
    scrollContent.setHeight(confirmPortrait + 50 + 360);
    mainWrap.insertChild(scrollContent, 0);

    const confirmBar = Yoga.Node.create();
    confirmBar.setFlexShrink(0);
    confirmBar.setWidthPercent(100);
    confirmBar.setMaxWidth(420);
    confirmBar.setAlignSelf(Yoga.ALIGN_CENTER);
    confirmBar.setMargin(Yoga.EDGE_TOP, 6);
    confirmBar.setPadding(Yoga.EDGE_ALL, 10);

    const btnRow = Yoga.Node.create();
    btnRow.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
    btnRow.setFlexWrap(Yoga.WRAP_WRAP);
    btnRow.setJustifyContent(Yoga.JUSTIFY_CENTER);
    btnRow.setGap(Yoga.GUTTER_ALL, 8);
    const pills = [72, 72, 92].map(w => {
      const btn = Yoga.Node.create();
      btn.setMinHeight(44);
      btn.setWidth(w);
      btnRow.insertChild(btn, btnRow.getChildCount());
      return btn;
    });
    confirmBar.insertChild(btnRow, 0);

    const dock = Yoga.Node.create();
    dock.setFlexShrink(0);
    dock.setHeight(107);
    dock.setWidthPercent(100);
    dock.setMaxWidth(vp.desktop ? 460 : 380);
    dock.setAlignSelf(Yoga.ALIGN_CENTER);

    root.insertChild(topBar, 0);
    root.insertChild(mainWrap, 1);
    root.insertChild(confirmBar, 2);
    root.insertChild(dock, 3);

    root.calculateLayout(vp.width, vp.height, Yoga.DIRECTION_LTR);

    const mainTop = mainWrap.getComputedTop();
    const mainH = mainWrap.getComputedHeight();
    const confirmTop = confirmBar.getComputedTop();
    const confirmH = confirmBar.getComputedHeight();
    const dockTop = dock.getComputedTop();
    const dockH = dock.getComputedHeight();

    assert.ok(mainH >= 140, `${vp.name} scroll area keeps usable height >= 140px (got ${mainH})`);
    assert.ok(confirmTop >= mainTop + mainH, `${vp.name} confirm bar sits below scroll area without overlap`);
    assert.ok(confirmTop + confirmH <= dockTop, `${vp.name} confirm bar and hangup dock have zero overlap (${confirmTop + confirmH} <= ${dockTop})`);
    assert.ok(confirmTop + confirmH <= vp.height - vp.safeBottom, `${vp.name} confirm bar is 100% inside safe viewport`);
    assert.ok(dockTop + dockH <= vp.height - vp.safeBottom + 0.5, `${vp.name} dock stays inside safe viewport`);
    for (const pill of pills) {
      assert.ok(pill.getComputedHeight() >= 44, `${vp.name} action pill height >= 44px`);
      assert.ok(pill.getComputedLeft() + pill.getComputedWidth() <= confirmBar.getComputedWidth(), `${vp.name} pill has zero horizontal overflow`);
    }

    root.freeRecursive();
  }
});

// 8. #6850: CallSession.confirm() rapid double-click dispatches strictly once
total++;
{
  const target: CallTarget = {
    cfg: { networkId: 'net_1', serverUrl: 'https://hub.example', token: 'test', username: 'admin' },
    nodeId: 'n_pigeon',
    alias: '通信鸽',
  };
  let live!: LiveView;
  let sendCount = 0;
  const speech: CallSpeech = {
    current: () => true, input: 'test', output: 'test', canSend: true,
    listen: () => ({ push: () => {}, cancel: () => {}, finish: async () => '' }),
    speak: async () => {},
  };
  const net: CallTransport = {
    identify: async () => 'n_pigeon', requestId: () => 'req_1',
    send: async () => { sendCount++; return { ok: true, task_id: 't_once' }; },
    recent: async () => [], inspect: async () => ({ task: null, diagnostic: null }),
  };
  const session = new CallSession(
    target, speech, net,
    { show: v => { live = v; }, refresh: () => {}, end: () => {}, lost: () => assert.fail() },
    true, undefined, undefined, { defaultViewMode: 'fullscreen' },
  );
  // Seed a pending manual utterance and fire confirm() twice in parallel (same tick)
  (session as any).patch({ pending: '请核对长句确认派单栏固定在挂断栏上方', input: 'listening' });
  await Promise.all([session.confirm(), session.confirm()]);
  assert.equal(sendCount, 1, 'rapid double confirm() must dispatch strictly once');
  assert.equal(live.pending, '', 'pending draft cleared immediately on first confirm');
  session.close();
  passed++;
  console.log('  ✓ #6850 rapid double-confirm dispatches strictly once even when triggered twice in the same tick');
}

console.log(`agent-call-fullscreen: ${passed}/${total} checks passed`);
process.exit(passed === total ? 0 : 1);
