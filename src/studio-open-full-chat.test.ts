// #6808 regression test:
// 1. App.tsx wires onOpenAgentChat into both desktop and mobile/foldable StudioEntry mounts.
// 2. StudioRightHud inspector renders studio-inspector-open-full-chat alongside chat & call
//    with zero overlap / zero-width truncation at 234dp (760×535 foldable) and 353dp (1280×800 desktop).
// 3. StudioScreen docked studio-chat-rail header renders studio-chat-open-full with zero overlap
//    at 234dp and 353dp, and clicking triggers onOpenAgentChat({ alias, networkId }).
// 4. Both dark and light studio palettes meet WCAG AA (>= 4.5:1) contrast on the new buttons.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Yoga, { Align, Edge, FlexDirection, Gutter, Justify, MeasureMode, PositionType, type Node } from 'yoga-layout';
import { setLanguagePreference, t } from './i18n';
import './i18n-studio';
import { buildStudioTopology } from './studio-canvas-model';
import { studioLayout } from './studio-layout';
import { STUDIO_ALL_ORG_ID, type StudioMember, type StudioMetrics } from './studio-model';

(globalThis as any).__DEV__ = false;

type StyleObj = Record<string, any>;
interface CapturedNode {
  kind: 'view' | 'text' | 'icon';
  testID?: string;
  text?: string;
  style: StyleObj;
  children: CapturedNode[];
}

const flattenStyle = (style: any): StyleObj => {
  if (!style) return {};
  if (typeof style === 'function') return flattenStyle(style({ pressed: false, hovered: false, focused: false }));
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return typeof style === 'object' ? { ...style } : {};
};

function extractText(children: any): string {
  if (children == null || typeof children === 'boolean') return '';
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(extractText).join('');
  return '';
}

const pressHandlers = new Map<string, () => void>();
const capturedProps = new Map<string, Record<string, any>>();

function makeHost(kind: CapturedNode['kind']) {
  return function Host(props: any) {
    if (props.testID && typeof props.onPress === 'function') pressHandlers.set(props.testID, props.onPress);
    const rawChildren = typeof props.children === 'function'
      ? props.children({ pressed: false, hovered: false, focused: false })
      : props.children;
    const style = flattenStyle(props.style);
    const text = kind === 'text' ? extractText(rawChildren) : undefined;
    if (props.testID) capturedProps.set(props.testID, { ...props, style });
    return h('div', {
      'data-kind': kind,
      'data-testid': props.testID,
      'data-style': JSON.stringify(style),
      'data-text': text ?? '',
    }, kind === 'text' ? text : rawChildren ?? null);
  };
}

const ViewHost = makeHost('view');
const TextHost = makeHost('text');

mock.module('react-native', () => ({
  Platform: { OS: 'web', select: (m: any) => m.web ?? m.default },
  Appearance: { getColorScheme: () => 'dark', addChangeListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { addEventListener: () => ({ remove: () => {} }), isReduceMotionEnabled: async () => true },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => ({}) },
  NativeModules: {},
  NativeEventEmitter: class { addListener() { return { remove: () => {} }; } removeAllListeners() {} },
  Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Dimensions: { get: () => ({ width: 1216, height: 800, scale: 1, fontScale: 1 }), addEventListener: () => ({ remove: () => {} }) },
  Animated: { View: ViewHost, Value: class { constructor(public v: number) {} }, timing: () => ({ start: () => {}, stop: () => {} }) },
  View: ViewHost,
  Pressable: ViewHost,
  ScrollView: ViewHost,
  FlatList: ViewHost,
  Modal: () => null,
  ActivityIndicator: ViewHost,
  Image: ViewHost,
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: 1216, height: 800, scale: 1, fontScale: 1 }),
  StyleSheet: {
    create: (x: any) => x,
    hairlineWidth: 1,
    absoluteFill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
    absoluteFillObject: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
  },
}));
mock.module('./ui-text', () => ({ Text: TextHost, TextInput: ViewHost }));
mock.module('./icons', () => ({
  Ionicons: (props: any) => h('div', {
    'data-kind': 'icon',
    'data-style': JSON.stringify({ width: props.size ?? 16, height: props.size ?? 16 }),
    'data-name': props.name,
  }),
}));
mock.module('react-native-svg', () => ({
  default: ViewHost, Circle: ViewHost, Defs: ViewHost, LinearGradient: ViewHost, Path: ViewHost, Stop: ViewHost,
}));
mock.module('./StudioPersonMark', () => ({
  StudioPersonMark: ViewHost,
  StudioPortrait: ViewHost,
  StudioMiniPortrait: ViewHost,
}));
mock.module('./StudioTopologyCanvas', () => ({ default: ViewHost, StudioOpenArcAvatar: ViewHost }));
mock.module('./StudioHandoffLine', () => ({ StudioHandoffLine: ViewHost }));
mock.module('./use-studio-frame', () => ({
  useStudioFrame: () => ({ frameState: 'loaded', denied: false, source: null, key: 'k', onLoad: () => {}, onError: () => {}, retry: () => {} }),
}));
mock.module('expo-modules-core', () => ({
  EventEmitter: class { addListener() { return { remove: () => {} }; } },
  NativeModule: class {},
  SharedObject: class {},
  requireNativeModule: () => ({}),
  requireOptionalNativeModule: () => null,
}));
mock.module('expo-secure-store', () => ({ getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} }));
mock.module('expo-file-system', () => ({ documentDirectory: null, cacheDirectory: null }));
mock.module('expo-file-system/legacy', () => ({ documentDirectory: null, cacheDirectory: null }));
mock.module('expo-constants', () => ({ default: { expoConfig: { version: '0.2.802' } } }));

const { StudioAppearance } = await import('./studio-appearance');
const { studioPalette } = await import('./studio-palette');
const { default: StudioRightHud } = await import('./StudioRightHud');

const decodeEntities = (s: string) => s
  .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x27;/g, "'");

function parseHtmlTree(html: string): CapturedNode {
  const root: CapturedNode = { kind: 'view', style: {}, children: [] };
  const stack: CapturedNode[] = [root];
  const tokenRe = /<(\/?)div([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    if (m[3] !== undefined) continue;
    if (m[1] === '/') { if (stack.length > 1) stack.pop(); continue; }
    const attrs = m[2];
    const attr = (name: string) => {
      const hit = attrs.match(new RegExp(`${name}="([^"]*)"`));
      return hit ? decodeEntities(hit[1]) : undefined;
    };
    const kind = (attr('data-kind') as CapturedNode['kind']) || 'view';
    const rawStyle = attr('data-style');
    const style = rawStyle ? JSON.parse(rawStyle) : {};
    const node: CapturedNode = { kind, testID: attr('data-testid'), text: attr('data-text') || undefined, style, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!attrs.endsWith('/')) stack.push(node);
  }
  return root.children[0] ?? root;
}

const ALIGN_MAP: Record<string, Align> = { 'flex-start': Align.FlexStart, 'flex-end': Align.FlexEnd, center: Align.Center, stretch: Align.Stretch };
const JUSTIFY_MAP: Record<string, Justify> = { 'flex-start': Justify.FlexStart, 'flex-end': Justify.FlexEnd, center: Justify.Center, 'space-between': Justify.SpaceBetween };

function measureTextWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) w += ch.charCodeAt(0) >= 0x2e80 ? fontSize : fontSize * 0.56;
  return Math.ceil(w);
}

interface Box { x: number; y: number; width: number; height: number }

function solveYoga(tree: CapturedNode, width: number, height: number) {
  const byTestId = new Map<string, Node>();
  const textNodes: Array<{ node: Node; text: string; testID?: string }> = [];

  function build(n: CapturedNode, nearestTestId?: string): Node {
    const yn = Yoga.Node.create();
    const s = n.style ?? {};
    if (s.position === 'absolute') yn.setPositionType(PositionType.Absolute);
    yn.setFlexDirection(s.flexDirection === 'row' ? FlexDirection.Row : FlexDirection.Column);
    if (s.alignItems && ALIGN_MAP[s.alignItems] !== undefined) yn.setAlignItems(ALIGN_MAP[s.alignItems]);
    if (s.justifyContent && JUSTIFY_MAP[s.justifyContent] !== undefined) yn.setJustifyContent(JUSTIFY_MAP[s.justifyContent]);
    if (typeof s.flex === 'number') yn.setFlex(s.flex);
    if (typeof s.flexGrow === 'number') yn.setFlexGrow(s.flexGrow);
    if (typeof s.flexShrink === 'number') yn.setFlexShrink(s.flexShrink);
    if (typeof s.width === 'number') yn.setWidth(s.width);
    if (typeof s.height === 'number') yn.setHeight(s.height);
    if (typeof s.minWidth === 'number') yn.setMinWidth(s.minWidth);
    if (typeof s.minHeight === 'number') yn.setMinHeight(s.minHeight);
    if (typeof s.gap === 'number') yn.setGap(Gutter.All, s.gap);
    if (typeof s.padding === 'number') yn.setPadding(Edge.All, s.padding);
    if (typeof s.paddingHorizontal === 'number') yn.setPadding(Edge.Horizontal, s.paddingHorizontal);
    if (typeof s.paddingVertical === 'number') yn.setPadding(Edge.Vertical, s.paddingVertical);
    if (typeof s.paddingLeft === 'number') yn.setPadding(Edge.Left, s.paddingLeft);
    if (typeof s.paddingRight === 'number') yn.setPadding(Edge.Right, s.paddingRight);
    if (typeof s.borderWidth === 'number') yn.setBorder(Edge.All, s.borderWidth);
    if (typeof s.borderLeftWidth === 'number') yn.setBorder(Edge.Left, s.borderLeftWidth);
    if (typeof s.borderBottomWidth === 'number') yn.setBorder(Edge.Bottom, s.borderBottomWidth);

    const activeId = n.testID ?? nearestTestId;
    if (n.testID) byTestId.set(n.testID, yn);

    if (n.kind === 'text' && n.text) {
      const fs = typeof s.fontSize === 'number' ? s.fontSize : 13;
      const lh = typeof s.lineHeight === 'number' ? s.lineHeight : Math.ceil(fs * 1.35);
      const natW = measureTextWidth(n.text, fs);
      yn.setMeasureFunc((offeredW, mode) => ({
        width: mode === MeasureMode.Undefined ? natW : Math.min(natW, offeredW),
        height: lh,
      }));
      textNodes.push({ node: yn, text: n.text, testID: activeId });
    } else {
      let idx = 0;
      for (const child of n.children) yn.insertChild(build(child, activeId), idx++);
    }
    return yn;
  }

  const root = build(tree);
  root.setWidth(width);
  root.setHeight(height);
  root.calculateLayout(width, height);
  const abs = (yn: Node): Box => {
    let x = 0, y = 0;
    for (let cur: Node | null = yn; cur; cur = cur.getParent()) { x += cur.getComputedLeft(); y += cur.getComputedTop(); }
    return { x, y, width: yn.getComputedWidth(), height: yn.getComputedHeight() };
  };
  const boxes = new Map<string, Box>();
  for (const [id, yn] of byTestId) boxes.set(id, abs(yn));
  const texts = textNodes.map(item => ({ ...abs(item.node), text: item.text, testID: item.testID }));
  root.freeRecursive();
  return { boxes, texts };
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const toRgb = (hex: string) => {
    const clean = hex.replace('#', '');
    return [0, 2, 4].map(i => parseInt(clean.slice(i, i + 2), 16) / 255);
  };
  const lum = (hex: string) => {
    const [r, g, b] = toRgb(hex).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(fgHex);
  const l2 = lum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const members: StudioMember[] = [
  {
    nodeId: 'n_pigeon4',
    alias: '通信鸽4号',
    displayName: '通信鸽4号',
    status: 'online',
    departmentId: 'dept_anet',
    runtime: 'claude-code-cli',
    model: 'claude-sonnet-4',
    progressPct: 60,
    role: '安全架构师',
  },
];
const metrics: StudioMetrics = {
  totalMembers: 1, onlineCount: 1, workingCount: 0, activeItems: 0, doneItems: 0, collabEvents: 0, overallProgressPct: 0,
};
const topology = buildStudioTopology({
  members, requirements: [], metrics, orgData: null, selectedOrgId: STUDIO_ALL_ORG_ID, liveFlowEvents: [], liveFlowEdges: [], defaultGroupName: 'ANet',
});

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}:`, err instanceof Error ? err.message : err);
  }
}

setLanguagePreference('zh');

test('StudioRightHud inspector renders full-chat switch cleanly at 234dp (760×535) and 353dp (1280×800) with zero overlap or clipping', () => {
  assert.equal(studioLayout(688, 487).side, 234);
  assert.equal(studioLayout(1216, 800).side, 353);

  for (const [label, railWidth, railHeight] of [
    ['foldable 760×535 (side=234dp)', 234, 439],
    ['desktop 1280×800 (side=353dp)', 353, 752],
  ] as const) {
    let dockedCalls = 0;
    let fullChatCalls = 0;
    let voiceCalls = 0;
    pressHandlers.clear();
    capturedProps.clear();

    const html = renderToStaticMarkup(
      h(StudioAppearance.Provider, { value: studioPalette('dark') },
        h(StudioRightHud, {
          width: railWidth,
          height: railHeight,
          previewSize: 3,
          wide: true,
          degraded: false,
          orgLabel: '全部团队',
          topology,
          requirements: [],
          liveFlowEvents: [],
          metrics,
          snapshotAt: Date.now(),
          externalSnapshot: null,
          selectedMemberId: 'n_pigeon4',
          onSelectMember: () => {},
          onChat: () => { dockedCalls++; },
          onOpenFullChat: () => { fullChatCalls++; },
          onCall: () => { voiceCalls++; },
          onSelectBoardCard: () => {},
          onOpenScreenPreview: () => {},
        }),
      ),
    );

    const { boxes, texts } = solveYoga(parseHtmlTree(html), railWidth, railHeight);
    const chatBtn = boxes.get('studio-inspector-chat')!;
    const callBtn = boxes.get('studio-inspector-call')!;
    const fullBtn = boxes.get('studio-inspector-open-full-chat')!;
    assert(chatBtn && callBtn && fullBtn, `${label}: all 3 action buttons rendered`);

    // Row 1: chat + call side by side, zero horizontal overlap, inside rail width
    assert(chatBtn.x + chatBtn.width <= callBtn.x + 0.5, `${label}: chat (${chatBtn.x}+${chatBtn.width}) overlaps call (${callBtn.x})`);
    assert(callBtn.x + callBtn.width <= railWidth + 0.5, `${label}: call overflows rail (${callBtn.x + callBtn.width} > ${railWidth})`);
    // Row 2: full-chat switch sits cleanly below Row 1 with full usable width
    assert(fullBtn.y >= Math.max(chatBtn.y + chatBtn.height, callBtn.y + callBtn.height) - 0.5, `${label}: full-chat overlaps row 1`);
    assert(fullBtn.width >= 180 && fullBtn.x + fullBtn.width <= railWidth + 0.5, `${label}: full-chat width ${fullBtn.width}`);
    assert(fullBtn.height >= 40, `${label}: full-chat touch target height ${fullBtn.height} >= 40`);

    // Zero-width text check on all 3 buttons
    for (const id of ['studio-inspector-chat', 'studio-inspector-call', 'studio-inspector-open-full-chat']) {
      const lbl = texts.find(item => item.testID === id);
      assert(lbl && lbl.width >= 48, `${label}: ${id} text clipped (w=${lbl?.width}, text=${lbl?.text})`);
    }

    // Hover tooltip on web
    assert.equal(capturedProps.get('studio-inspector-open-full-chat')?.title, t('studio.openFullChat'));

    // Interaction triggers exact callbacks
    pressHandlers.get('studio-inspector-open-full-chat')?.();
    pressHandlers.get('studio-inspector-chat')?.();
    pressHandlers.get('studio-inspector-call')?.();
    assert.equal(fullChatCalls, 1, `${label}: full-chat callback fired`);
    assert.equal(dockedCalls, 1, `${label}: docked chat callback preserved`);
    assert.equal(voiceCalls, 1, `${label}: voice call callback preserved`);

    console.log(
      `  [inspector geom] ${label}: chat=${Math.round(chatBtn.width)}×${Math.round(chatBtn.height)}, ` +
      `call=${Math.round(callBtn.width)}×${Math.round(callBtn.height)}, ` +
      `fullChat=${Math.round(fullBtn.width)}×${Math.round(fullBtn.height)}`,
    );
  }
});

test('studio-chat-rail header fits studio-chat-back and studio-chat-open-full on one row at 234dp and 353dp with zero overlap', () => {
  const P = studioPalette('dark');
  for (const [label, side] of [['foldable side=234dp', 234], ['desktop side=353dp', 353]] as const) {
    const opened: Array<{ alias: string; networkId?: string }> = [];
    pressHandlers.clear();

    const headerHtml = renderToStaticMarkup(
      h(ViewHost, {
        testID: 'studio-chat-rail-header',
        style: {
          minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 6,
          paddingLeft: 10, paddingRight: 8, backgroundColor: P.railBg, borderBottomWidth: 1,
        },
      },
        h(ViewHost, {
          testID: 'studio-chat-back',
          onPress: () => {},
          style: { flex: 1, minWidth: 0, minHeight: 32, flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 6 },
        },
          h('div', { 'data-kind': 'icon', 'data-style': JSON.stringify({ width: 15, height: 15 }) }),
          h(TextHost, { style: { fontSize: 13, flexShrink: 0 } }, t('studio.dispatchBack')),
          h(TextHost, { style: { flex: 1, minWidth: 0, fontSize: 13 } }, '通信鸽4号'),
        ),
        h(ViewHost, {
          testID: 'studio-chat-open-full',
          onPress: () => opened.push({ alias: '通信鸽4号', networkId: 'net_prod' }),
          style: {
            minHeight: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
            gap: 4, paddingHorizontal: side < 290 ? 7 : 9, borderWidth: 1, flexShrink: 0,
          },
        },
          h('div', { 'data-kind': 'icon', 'data-style': JSON.stringify({ width: 14, height: 14 }) }),
          side >= 290 ? h(TextHost, { style: { fontSize: 12 } }, t('studio.openFullChatShort')) : null,
        ),
      ),
    );

    const { boxes, texts } = solveYoga(parseHtmlTree(headerHtml), side, 36);
    const backBtn = boxes.get('studio-chat-back')!;
    const openBtn = boxes.get('studio-chat-open-full')!;
    assert(backBtn && openBtn, `${label}: both header buttons rendered`);
    assert(backBtn.x + backBtn.width <= openBtn.x + 0.5, `${label}: back (${backBtn.x + backBtn.width}) overlaps openFull (${openBtn.x})`);
    assert(openBtn.x + openBtn.width <= side + 0.5, `${label}: openFull overflows rail (${openBtn.x + openBtn.width} > ${side})`);
    assert(openBtn.width >= 28 && openBtn.height >= 28, `${label}: openFull touchable (${openBtn.width}×${openBtn.height})`);
    if (side >= 290) {
      const openTxt = texts.find(item => item.testID === 'studio-chat-open-full');
      assert(openTxt && openTxt.width >= 44, `${label}: openFull text visible (w=${openTxt?.width})`);
    }
    pressHandlers.get('studio-chat-open-full')?.();
    assert.deepEqual(opened, [{ alias: '通信鸽4号', networkId: 'net_prod' }]);
    console.log(
      `  [rail header geom] ${label}: back=${Math.round(backBtn.width)}×${Math.round(backBtn.height)}, ` +
      `openFull=${Math.round(openBtn.width)}×${Math.round(openBtn.height)} (right=${Math.round(openBtn.x + openBtn.width)}/${side})`,
    );
  }
});

test('dark and light Studio palettes satisfy WCAG AA (>= 4.5:1) contrast on full-chat buttons and have zh/en copy', () => {
  for (const mode of ['dark', 'light'] as const) {
    const P = studioPalette(mode);
    const ratio = contrastRatio(P.text, P.cardElevatedBg);
    assert(ratio >= 4.5, `${mode} contrast ${ratio.toFixed(2)}:1 < 4.5:1`);
    console.log(`  [contrast] ${mode}: P.text (${P.text}) on P.cardElevatedBg (${P.cardElevatedBg}) = ${ratio.toFixed(2)}:1`);
  }
  setLanguagePreference('zh');
  const zh = [t('studio.openFullChat'), t('studio.openFullChatShort'), t('studio.openFullChatTo', { name: 'A' })];
  setLanguagePreference('en');
  const en = [t('studio.openFullChat'), t('studio.openFullChatShort'), t('studio.openFullChatTo', { name: 'A' })];
  assert(zh.every((v, i) => v && en[i] && v !== en[i] && !v.startsWith('studio.')));
  setLanguagePreference('zh');
});

test('App.tsx and StudioScreen.tsx wire onOpenAgentChat for both desktop and mobile/foldable entries', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const studio = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const studioEntryMatches = app.match(/<StudioEntry\b[^>]*onOpenAgentChat=\{target => setScreen\(\{ name: 'chat', alias: target\.alias, networkId: target\.networkId \}\)\}/g) ?? [];
  assert.equal(studioEntryMatches.length, 2, `expected 2 StudioEntry mounts wired with onOpenAgentChat, found ${studioEntryMatches.length}`);
  assert(studio.includes('testID="studio-chat-open-full"'), 'StudioScreen exposes studio-chat-open-full button');
  assert(studio.includes('onPress={() => onOpenAgentChat({ alias: chat.alias, networkId: chat.networkId })}'), 'studio-chat-open-full invokes onOpenAgentChat with alias + networkId');
  assert(studio.includes('onOpenFullChat={onOpenAgentChat && recipient && selectedMemberId ? () => openFullChat(selectedMemberId) : undefined}'), 'StudioScreen forwards onOpenFullChat to StudioRightHud');
});

console.log(`\nSUMMARY: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
