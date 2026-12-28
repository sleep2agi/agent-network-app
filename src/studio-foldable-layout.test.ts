// #6791 regression test: unfolded foldable & tablet Studio aligns with desktop wide layout,
// syncs MobileNavRail + shell with StudioAppearance dark/light palette, keeps phone portrait
// and phone landscape on the compact three-tab mobile layout, and measures real Yoga bounding
// boxes across viewports (390×844, 844×390, 760×535, 840×590, 862×610, 980×680, 1280×800).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Yoga, { Align, Edge, FlexDirection, Gutter, Justify, MeasureMode, PositionType, type Node } from 'yoga-layout';
import { setLanguagePreference } from './i18n';
import './i18n-studio';
import { chooseAppLayout } from './wide-layout';
import { contentWidthBesideRail, iconRailWidth, mobileRailWidth, navChromeFor, railIconsOnly } from './nav-chrome';
import { studioBoardShelf, studioLayout } from './studio-layout';
import type { OrgData } from './org-model';
import { STUDIO_ALL_ORG_ID, type StudioMember, type StudioMetrics, type StudioRequirementItem } from './studio-model';

(globalThis as any).__DEV__ = false;

type StyleObj = Record<string, any>;
interface CapturedNode {
  kind: 'view' | 'text' | 'icon' | 'input';
  testID?: string;
  text?: string;
  style: StyleObj;
  children: CapturedNode[];
  meta?: Record<string, any>;
}

const flattenStyle = (style: any): StyleObj => {
  if (!style) return {};
  if (typeof style === 'function') return flattenStyle(style({ pressed: false, hovered: false, focused: false }));
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return typeof style === 'object' ? { ...style } : {};
};

let currentWindow = { width: 800, height: 545 };
let glowEnabled = false;
let currentOs: 'android' | 'web' = 'android';

const capturedRoots: CapturedNode[] = [];
const capturedByTestId = new Map<string, CapturedNode>();
const capturedBrandMarks: Array<{ mode?: string; size?: number }> = [];
const capturedIcons: Array<{ name: string; color?: string; size?: number }> = [];
const capturedViews: Array<{ testID?: string; style: StyleObj }> = [];
const capturedTexts: Array<{ text: string; style: StyleObj }> = [];

function extractText(children: any): string {
  if (children == null || typeof children === 'boolean') return '';
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(extractText).join('');
  return '';
}

function makeHost(kind: CapturedNode['kind']) {
  return function Host(props: any) {
    const rawChildren = typeof props.children === 'function'
      ? props.children({ pressed: false, hovered: false, focused: false })
      : props.children;
    const style = flattenStyle(props.style);
    const text = kind === 'text' ? extractText(rawChildren) : kind === 'input' ? (props.value || props.placeholder || '') : undefined;
    if (props.testID) capturedViews.push({ testID: props.testID, style });
    if (kind === 'text' && text) capturedTexts.push({ text, style });
    return h('div', {
      'data-kind': kind,
      'data-testid': props.testID,
      'data-style': JSON.stringify(style),
      'data-text': text ?? '',
      'data-size': props.size != null ? String(props.size) : undefined,
      'data-color': props.color != null ? String(props.color) : undefined,
      'data-name': props.name ?? undefined,
    }, kind === 'text' ? text : rawChildren ?? null);
  };
}

const ViewHost = makeHost('view');
const TextHost = makeHost('text');
const InputHost = makeHost('input');

mock.module('react-native', () => ({
  Platform: { get OS() { return currentOs; }, select: (m: any) => m[currentOs] ?? m.default },
  Appearance: { getColorScheme: () => 'light', addChangeListener: () => ({ remove: () => {} }) },
  AccessibilityInfo: { addEventListener: () => ({ remove: () => {} }), isReduceMotionEnabled: async () => true },
  TurboModuleRegistry: { get: () => null, getEnforcing: () => ({}) },
  NativeModules: {},
  NativeEventEmitter: class { addListener() { return { remove: () => {} }; } removeAllListeners() {} },
  Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Linking: { openURL: async () => {}, canOpenURL: async () => false },
  PixelRatio: { get: () => 2, getFontScale: () => 1, roundToNearestPixel: (n: number) => Math.round(n) },
  Alert: { alert: () => {} },
  Dimensions: { get: () => ({ width: currentWindow.width, height: currentWindow.height, scale: 1, fontScale: 1 }), addEventListener: () => ({ remove: () => {} }) },
  Animated: { View: ViewHost, Value: class { constructor(public v: number) {} }, timing: () => ({ start: () => {}, stop: () => {} }) },
  View: ViewHost,
  Pressable: ViewHost,
  ScrollView: ViewHost,
  FlatList: ViewHost,
  Modal: () => null,
  ActivityIndicator: ViewHost,
  Image: ViewHost,
  ToastAndroid: { show: () => {}, SHORT: 0 },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ width: currentWindow.width, height: currentWindow.height, scale: 1, fontScale: 1 }),
  StyleSheet: {
    create: (x: any) => x,
    hairlineWidth: 1,
    absoluteFill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
    absoluteFillObject: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
  },
}));
mock.module('./ui-text', () => ({ Text: TextHost, TextInput: InputHost }));
mock.module('./icons', () => ({
  Ionicons: (props: any) => {
    capturedIcons.push({ name: props.name, color: props.color, size: props.size });
    return h('div', {
      'data-kind': 'icon',
      'data-style': JSON.stringify({ width: props.size ?? 16, height: props.size ?? 16 }),
      'data-name': props.name,
      'data-color': props.color ?? '',
    });
  },
}));
mock.module('./brand-mark', () => ({
  BrandMark: (props: any) => {
    capturedBrandMarks.push({ mode: props.mode, size: props.size });
    return h('div', { 'data-kind': 'view', 'data-testid': 'brand-mark', 'data-mode': props.mode ?? '', 'data-style': JSON.stringify(flattenStyle(props.style)) });
  },
}));
mock.module('./ConnectivityIndicator', () => ({
  default: (props: any) => h('div', { 'data-kind': 'view', 'data-testid': 'connectivity-indicator', 'data-style': JSON.stringify(flattenStyle(props.labelStyle)) }),
}));
mock.module('./glow-mode', () => ({ mobileGlowActive: () => glowEnabled }));
mock.module('expo-modules-core', () => ({
  EventEmitter: class { addListener() { return { remove: () => {} }; } },
  NativeModule: class {},
  SharedObject: class {},
  requireNativeModule: () => ({}),
  requireOptionalNativeModule: () => null,
}));
mock.module('expo-file-system', () => ({ documentDirectory: null, cacheDirectory: null }));
mock.module('expo-file-system/legacy', () => ({ documentDirectory: null, cacheDirectory: null }));
mock.module('expo-constants', () => ({ default: { expoConfig: { version: '0.2.799' } } }));
mock.module('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
mock.module('./safe-area-runtime', () => ({
  useModalSafePadding: () => ({ paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 }),
}));
mock.module('./ModalKeyboardAvoider', () => ({ default: ViewHost }));
mock.module('./storage', () => ({
  loadStudioChoice: async () => null,
  saveStudioChoice: async () => {},
  saveThemeWhitePoint: async () => {},
  loadThemeWhitePoint: async () => null,
}));
mock.module('./version', () => ({ APP_VERSION: '0.2.799' }));
mock.module('./window-fullscreen', () => ({
  isWindowFullscreenSupported: (os: string) => os === 'web',
  toggleWindowFullscreen: async () => false,
  useWindowFullscreen: () => false,
  windowFullscreenShortcutLabel: () => 'F11',
}));
mock.module('./model-display-prefs', () => ({ useShowModelInfo: () => false }));
mock.module('./useVoiceInput', () => ({ useVoiceInput: () => ({ available: false, state: { phase: 'idle' } }) }));
mock.module('./ChatScreen', () => ({ default: () => h('div', { 'data-kind': 'view', 'data-testid': 'mock-chat' }) }));
mock.module('./StudioScreenPreviewModal', () => ({ default: () => null }));
mock.module('./StudioTopologyCanvas', () => ({ default: ViewHost, StudioOpenArcAvatar: ViewHost }));
mock.module('./StudioTeamMap', () => ({ default: ViewHost }));
mock.module('./StudioOrganization', () => ({ default: ViewHost }));
mock.module('./StudioOverview', () => ({ default: ViewHost }));
mock.module('./StudioNodeCallPanel', () => ({ StudioNodeCallPanel: () => null }));
mock.module('./useAgentCall', () => ({ peekResumableCall: () => null, releaseUnclaimedCall: () => {} }));
mock.module('./StudioPersonMark', () => ({
  StudioPersonMark: ViewHost,
  StudioPortrait: ViewHost,
  StudioMiniPortrait: ViewHost,
}));
mock.module('./StudioHandoffLine', () => ({ StudioHandoffLine: ViewHost }));
mock.module('./use-studio-frame', () => ({
  useStudioFrame: () => ({ frameState: 'loaded', denied: false, source: null, key: 'k', onLoad: () => {}, onError: () => {}, retry: () => {} }),
}));
mock.module('react-native-svg', () => ({
  default: ViewHost,
  Circle: ViewHost,
  Defs: ViewHost,
  LinearGradient: ViewHost,
  Path: ViewHost,
  Stop: ViewHost,
}));
mock.module('./StudioPanoramaCanvas', () => ({
  default: (props: any) => {
    const panoramaNode = h('div', { 'data-kind': 'view', 'data-testid': 'studio-panorama-canvas', 'data-style': JSON.stringify({ flex: 1, minHeight: 0 }) });
    return props.workspace?.render ? props.workspace.render(panoramaNode) : panoramaNode;
  },
}));

const orgData: OrgData = {
  departments: [
    { id: 'dept_tmai', name: 'TMAI', parent_id: null, leader_user_id: null, sort: 1, member_count: 3 },
    { id: 'dept_client', name: '客户端', parent_id: 'dept_tmai', leader_user_id: null, sort: 2, member_count: 2 },
  ],
  members: [],
};
const members: StudioMember[] = [
  { nodeId: 'n1', alias: 'pigeon-1', displayName: '通信鸽', status: 'working', departmentId: 'dept_tmai', runtime: 'codex-app-server', model: 'gpt-5', progressPct: 65, isCommander: true, code: 'CMD' },
  { nodeId: 'n2', alias: 'pigeon-3', displayName: '通信鸽3号', status: 'working', departmentId: 'dept_client', runtime: 'codex-app-server', model: 'gpt-5', progressPct: 80, code: 'CLI-2' },
  { nodeId: 'n3', alias: 'client-ou', displayName: '通信客户端欧', status: 'online', departmentId: 'dept_client', runtime: 'codex-app-server', model: 'gpt-5', progressPct: 50, code: 'CLI-1' },
];
const requirements: StudioRequirementItem[] = [
  { id: 'r1', seq: 6791, title: '折叠屏展开态与平板作战室对齐桌面端布局', column: 'doing', priority: 'high', ownerLabel: '通信鸽3号', groupName: '客户端', progressPct: 60, progressMeasured: true },
  { id: 'r2', seq: 6790, title: '桌面与移动端主题同步校验', column: 'doing', priority: 'normal', ownerLabel: '通信客户端欧', groupName: '客户端', progressPct: 40, progressMeasured: true },
  { id: 'r3', seq: 6789, title: '全景画布实时动态性能优化', column: 'done', priority: 'normal', ownerLabel: '通信鸽', groupName: 'TMAI', progressPct: 100, progressMeasured: true },
];
const metrics: StudioMetrics = {
  totalMembers: 3, onlineCount: 3, workingCount: 2, activeItems: 2, doneItems: 1, collabEvents: 1, overallProgressPct: 62,
};

mock.module('./use-studio-data', () => ({
  useStudioData: () => ({
    loading: false,
    refreshing: false,
    error: null,
    lastUpdatedAt: Date.now(),
    latencyMs: 42,
    resolvedNetworkId: 'net_demo',
    orgData,
    orgOptions: [
      { id: STUDIO_ALL_ORG_ID, name: '全部团队', pathLabel: '全部团队', isAll: true, memberCount: 3, childCount: 2 },
      { id: 'dept_tmai', name: 'TMAI', pathLabel: 'TMAI', isAll: false, memberCount: 3, childCount: 1 },
      { id: 'dept_client', name: '客户端', pathLabel: 'TMAI / 客户端', isAll: false, memberCount: 2, childCount: 0 },
    ],
    selectedOrgId: STUDIO_ALL_ORG_ID,
    selectedOrg: { id: STUDIO_ALL_ORG_ID, name: '全部团队', pathLabel: '全部团队', isAll: true, memberCount: 3, childCount: 2 },
    setSelectedOrgId: () => {},
    members,
    requirements,
    metrics,
    execution: { executing: 2, queued: 1, waiting: 0, partial: false, restricted: false, nodes: [] },
    liveFlowEvents: [],
    liveFlowEdges: [],
    chatAliases: new Map(members.map(m => [m.nodeId, m.alias])),
    externalSnapshot: null,
    externalStatus: 'idle',
    refresh: () => {},
    retryExternal: () => {},
  }),
}));

const { StudioAppearance } = await import('./studio-appearance');
const { studioPalette } = await import('./studio-palette');
const { colors, setThemeMode } = await import('./theme');
const { default: StudioScreen } = await import('./StudioScreen');
const { default: MobileNavRail } = await import('./MobileNavRail');

// ── Minimal HTML-to-tree parser + Yoga flexbox layout solver ─────────────────
const decodeEntities = (s: string) => s
  .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x27;/g, "'");

function parseHtmlTree(html: string): CapturedNode {
  const root: CapturedNode = { kind: 'view', style: {}, children: [] };
  const stack: CapturedNode[] = [root];
  const tokenRe = /<(\/?)div([^>]*)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    if (m[3] !== undefined) continue;
    if (m[1] === '/') {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = m[2];
    const attr = (name: string) => {
      const hit = attrs.match(new RegExp(`${name}="([^"]*)"`));
      return hit ? decodeEntities(hit[1]) : undefined;
    };
    const kind = (attr('data-kind') as CapturedNode['kind']) || 'view';
    const rawStyle = attr('data-style');
    const style = rawStyle ? JSON.parse(rawStyle) : {};
    const node: CapturedNode = {
      kind,
      testID: attr('data-testid'),
      text: attr('data-text') || undefined,
      style,
      children: [],
    };
    stack[stack.length - 1].children.push(node);
    if (!attrs.endsWith('/')) stack.push(node);
  }
  return root.children[0] ?? root;
}

const ALIGN_MAP: Record<string, Align> = {
  'flex-start': Align.FlexStart,
  'flex-end': Align.FlexEnd,
  center: Align.Center,
  stretch: Align.Stretch,
};
const JUSTIFY_MAP: Record<string, Justify> = {
  'flex-start': Justify.FlexStart,
  'flex-end': Justify.FlexEnd,
  center: Justify.Center,
  'space-between': Justify.SpaceBetween,
  'space-around': Justify.SpaceAround,
};

function measureTextNaturalWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) {
    w += ch.charCodeAt(0) >= 0x2e80 ? fontSize : fontSize * 0.56;
  }
  return Math.ceil(w);
}

interface Box { x: number; y: number; width: number; height: number; text?: string; kind: CapturedNode['kind'] }

function layoutWithYoga(tree: CapturedNode, width: number, height: number) {
  const byTestId = new Map<string, Node>();
  const textNodes: Array<{ node: Node; text: string; testID?: string }> = [];

  function build(n: CapturedNode, nearestTestId?: string): Node {
    const yn = Yoga.Node.create();
    const s = n.style ?? {};
    if (s.position === 'absolute') yn.setPositionType(PositionType.Absolute);
    if (typeof s.left === 'number') yn.setPosition(Edge.Left, s.left);
    if (typeof s.right === 'number') yn.setPosition(Edge.Right, s.right);
    if (typeof s.top === 'number') yn.setPosition(Edge.Top, s.top);
    if (typeof s.bottom === 'number') yn.setPosition(Edge.Bottom, s.bottom);
    if (s.flexDirection === 'row') yn.setFlexDirection(FlexDirection.Row);
    else yn.setFlexDirection(FlexDirection.Column);
    if (s.alignItems && ALIGN_MAP[s.alignItems] !== undefined) yn.setAlignItems(ALIGN_MAP[s.alignItems]);
    if (s.alignSelf && ALIGN_MAP[s.alignSelf] !== undefined) yn.setAlignSelf(ALIGN_MAP[s.alignSelf]);
    if (s.justifyContent && JUSTIFY_MAP[s.justifyContent] !== undefined) yn.setJustifyContent(JUSTIFY_MAP[s.justifyContent]);
    if (typeof s.flex === 'number') yn.setFlex(s.flex);
    if (typeof s.flexGrow === 'number') yn.setFlexGrow(s.flexGrow);
    if (typeof s.flexShrink === 'number') yn.setFlexShrink(s.flexShrink);
    if (typeof s.width === 'number') yn.setWidth(s.width);
    else if (typeof s.width === 'string' && s.width.endsWith('%')) yn.setWidthPercent(parseFloat(s.width));
    if (typeof s.height === 'number') yn.setHeight(s.height);
    else if (typeof s.height === 'string' && s.height.endsWith('%')) yn.setHeightPercent(parseFloat(s.height));
    if (typeof s.minWidth === 'number') yn.setMinWidth(s.minWidth);
    if (typeof s.maxWidth === 'number') yn.setMaxWidth(s.maxWidth);
    if (typeof s.minHeight === 'number') yn.setMinHeight(s.minHeight);
    if (typeof s.maxHeight === 'number') yn.setMaxHeight(s.maxHeight);
    if (typeof s.gap === 'number') yn.setGap(Gutter.All, s.gap);
    if (typeof s.padding === 'number') yn.setPadding(Edge.All, s.padding);
    if (typeof s.paddingHorizontal === 'number') yn.setPadding(Edge.Horizontal, s.paddingHorizontal);
    if (typeof s.paddingVertical === 'number') yn.setPadding(Edge.Vertical, s.paddingVertical);
    if (typeof s.paddingLeft === 'number') yn.setPadding(Edge.Left, s.paddingLeft);
    if (typeof s.paddingRight === 'number') yn.setPadding(Edge.Right, s.paddingRight);
    if (typeof s.paddingTop === 'number') yn.setPadding(Edge.Top, s.paddingTop);
    if (typeof s.paddingBottom === 'number') yn.setPadding(Edge.Bottom, s.paddingBottom);
    if (typeof s.borderWidth === 'number') yn.setBorder(Edge.All, s.borderWidth);
    if (typeof s.borderLeftWidth === 'number') yn.setBorder(Edge.Left, s.borderLeftWidth);
    if (typeof s.borderRightWidth === 'number') yn.setBorder(Edge.Right, s.borderRightWidth);
    if (typeof s.borderTopWidth === 'number') yn.setBorder(Edge.Top, s.borderTopWidth);
    if (typeof s.borderBottomWidth === 'number') yn.setBorder(Edge.Bottom, s.borderBottomWidth);

    const activeId = n.testID ?? nearestTestId;
    if (n.testID) byTestId.set(n.testID, yn);

    if (n.kind === 'text' && n.text) {
      const fs = typeof s.fontSize === 'number' ? s.fontSize : 13;
      const lh = typeof s.lineHeight === 'number' ? s.lineHeight : Math.ceil(fs * 1.35);
      const natW = measureTextNaturalWidth(n.text, fs);
      yn.setMeasureFunc((offeredW, mode) => ({
        width: mode === MeasureMode.Undefined ? natW : Math.min(natW, offeredW),
        height: lh,
      }));
      textNodes.push({ node: yn, text: n.text, testID: activeId });
    } else if (n.kind === 'input') {
      const fs = typeof s.fontSize === 'number' ? s.fontSize : 12;
      const natW = measureTextNaturalWidth(n.text || '搜索', fs);
      yn.setMeasureFunc((offeredW, mode) => ({
        width: mode === MeasureMode.Undefined ? natW : Math.min(natW, offeredW),
        height: Math.ceil(fs * 1.35),
      }));
    } else {
      let idx = 0;
      for (const child of n.children) {
        if (child.style?.display === 'none') continue;
        yn.insertChild(build(child, activeId), idx++);
      }
    }
    return yn;
  }

  const root = build(tree);
  root.setWidth(width);
  root.setHeight(height);
  root.calculateLayout(width, height);

  const abs = (yn: Node, kind: CapturedNode['kind'] = 'view', text?: string): Box => {
    let x = 0;
    let y = 0;
    for (let cur: Node | null = yn; cur; cur = cur.getParent()) {
      x += cur.getComputedLeft();
      y += cur.getComputedTop();
    }
    return { x, y, width: yn.getComputedWidth(), height: yn.getComputedHeight(), kind, text };
  };

  const boxes = new Map<string, Box>();
  for (const [id, yn] of byTestId) boxes.set(id, abs(yn));
  const texts = textNodes.map(t => ({ ...abs(t.node, 'text', t.text), testID: t.testID }));
  root.freeRecursive();
  return { boxes, texts };
}

function renderStudioViewport(opts: {
  os: 'android' | 'web';
  workspaceWidth: number;
  workspaceHeight: number;
  mode?: 'dark' | 'light';
}) {
  currentOs = opts.os;
  currentWindow = { width: opts.workspaceWidth, height: opts.workspaceHeight };
  capturedRoots.length = 0;
  capturedByTestId.clear();
  capturedViews.length = 0;
  capturedTexts.length = 0;
  const html = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(opts.mode ?? 'dark') },
      h(StudioScreen, {
        cfg: { serverUrl: 'https://hub.example.com', token: 'tok', networkId: 'net_demo', username: 'admin' },
        onToggleAppearance: () => {},
        mobileVisit: opts.os === 'android' ? { current: null } : undefined,
      }),
    ),
  );
  const tree = parseHtmlTree(html);
  const layout = layoutWithYoga(tree, opts.workspaceWidth, opts.workspaceHeight);
  return { html, ...layout };
}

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

// ── 1. End-to-end window → rail → StudioScreen workspace breakpoint matrix ───
test('window-to-workspace breakpoint matrix matches phones, unfolded foldables, tablets and desktop', () => {
  const cases = [
    // Phone portrait / folded cover: bottomTabs, compact 3-tab mobile studio
    { label: 'phone portrait 390×844', os: 'android', tauri: false, w: 390, h: 844, insetsV: 100, expectRail: false, expectWide: false },
    // Phone landscape: rail shown on Android >=700, but height < 460 keeps 3-tab mobile studio
    { label: 'phone landscape 844×390', os: 'android', tauri: false, w: 844, h: 390, insetsV: 40, expectRail: true, expectWide: false },
    // Foldable unfolded 2048×1449 @ ~2.7x = 760×535 whole window
    { label: 'foldable unfolded 760×535', os: 'android', tauri: false, w: 760, h: 535, insetsV: 48, expectRail: true, expectWide: true, expectRows: 1 },
    // Foldable unfolded 840×590 whole window
    { label: 'foldable unfolded 840×590', os: 'android', tauri: false, w: 840, h: 590, insetsV: 48, expectRail: true, expectWide: true, expectRows: 1 },
    // Foldable unfolded 862×610 whole window
    { label: 'foldable unfolded 862×610', os: 'android', tauri: false, w: 862, h: 610, insetsV: 48, expectRail: true, expectWide: true, expectRows: 1 },
    // Foldable unfolded / tablet 980×680 whole window (iconsOnly rail 56dp)
    { label: 'foldable / tablet 980×680', os: 'android', tauri: false, w: 980, h: 680, insetsV: 48, expectRail: true, expectWide: true, expectRows: 1 },
    // Desktop 1280×800 (64px desktop rail)
    { label: 'desktop 1280×800', os: 'web', tauri: true, w: 1280, h: 800, insetsV: 0, expectRail: false, expectWide: true, expectRows: 2 },
  ] as const;

  for (const c of cases) {
    const appLayout = chooseAppLayout({ os: c.os, tauri: c.tauri, width: c.w, height: c.h });
    const chrome = navChromeFor(appLayout, 'studio');
    assert.equal(chrome === 'rail', c.expectRail, `${c.label}: rail`);
    const railW = chrome === 'rail'
      ? (railIconsOnly(c.w) ? iconRailWidth(1) : mobileRailWidth(1))
      : c.tauri ? 64 : 0;
    const wsW = contentWidthBesideRail(c.w, 0, 0, railW);
    const wsH = c.h - c.insetsV;
    const sl = studioLayout(wsW, wsH);
    assert.equal(sl.wide, c.expectWide, `${c.label}: workspace ${wsW}×${wsH} wide`);
    if (c.expectWide) {
      assert.equal(sl.boardRows, c.expectRows, `${c.label}: boardRows`);
      assert(sl.side >= 224 && sl.side <= 448, `${c.label}: side=${sl.side}`);
      assert(wsW - sl.side >= 390, `${c.label}: canvas width ${wsW - sl.side} must stay spacious`);
    }
  }
});

// ── 2. Phone portrait & phone landscape keep three-tab mobile layout ─────────
test('phone portrait (390×844) and phone landscape (844×390) keep compact three-tab mobile layout', () => {
  for (const [label, w, h] of [['phone portrait', 390, 700], ['phone landscape', 772, 350]] as const) {
    const res = renderStudioViewport({ os: 'android', workspaceWidth: w, workspaceHeight: h });
    assert(res.boxes.has('studio-progress-strip'), `${label} keeps studio-progress-strip`);
    assert(res.boxes.has('studio-tab-map'), `${label} keeps studio-tab-map`);
    assert(res.boxes.has('studio-tab-board'), `${label} keeps studio-tab-board`);
    assert(res.boxes.has('studio-tab-activity'), `${label} keeps studio-tab-activity`);
    assert(!res.boxes.has('studio-hud-zone'), `${label} does not dock right HUD`);
    assert(!res.boxes.has('studio-board-zone'), `${label} does not dock bottom board on map tab`);
  }
});

// ── 3. Unfolded foldables & desktop geometry + zero-width / overlap guards ───
test('unfolded foldables (760×535, 840×590, 862×610, 980×680) and desktop (1280×800) align with desktop layout with zero topbar overlap or 0-width text', () => {
  const viewports = [
    { label: 'foldable 760×535 (ws 688×487)', os: 'android' as const, w: 688, h: 487, expectRows: 1 },
    { label: 'foldable 760×535 web (ws 688×487)', os: 'web' as const, w: 688, h: 487, expectRows: 1 },
    { label: 'foldable 840×590 (ws 768×542)', os: 'android' as const, w: 768, h: 542, expectRows: 1 },
    { label: 'foldable 862×610 (ws 790×562)', os: 'android' as const, w: 790, h: 562, expectRows: 1 },
    { label: 'foldable workspace 800×545', os: 'android' as const, w: 800, h: 545, expectRows: 1 },
    { label: 'foldable 980×680 (ws 924×632)', os: 'android' as const, w: 924, h: 632, expectRows: 1 },
    { label: 'desktop 1280×800 (ws 1216×800)', os: 'web' as const, w: 1216, h: 800, expectRows: 2 },
  ];

  const topbarOrder = [
    'studio-org-switcher',
    'studio-view-panorama',
    'studio-view-organization',
    'studio-view-classic',
    'studio-executing-count',
    'studio-top-search',
    'studio-call-launcher',
    'studio-present',
    'studio-appearance',
    'studio-theme-menu',
    'studio-refresh',
  ];

  for (const vp of viewports) {
    const res = renderStudioViewport({ os: vp.os, workspaceWidth: vp.w, workspaceHeight: vp.h });
    const sl = studioLayout(vp.w, vp.h);

    // Must drop mobile-only 42px top progress bar and 3-tab bar: canvas starts immediately under 48px topbar
    assert(!res.boxes.has('studio-progress-fill'), `${vp.label}: no mobile 42px progress bar strip`);
    assert(!res.boxes.has('studio-tab-map'), `${vp.label}: no mobile 3-tab bar`);
    assert(!res.boxes.has('studio-tab-board'), `${vp.label}: no mobile board tab`);
    assert(!res.boxes.has('studio-tab-activity'), `${vp.label}: no mobile activity tab`);

    // Must dock desktop canvas + right HUD + bottom board simultaneously
    const topbar = res.boxes.get('studio-topbar')!;
    const canvas = res.boxes.get('studio-canvas-zone')!;
    const hud = res.boxes.get('studio-hud-zone')!;
    const board = res.boxes.get('studio-board-zone')!;
    assert(topbar && canvas && hud && board, `${vp.label}: topbar/canvas/hud/board all visible`);
    assert.equal(topbar.height, 48, `${vp.label}: single-row 48px topbar`);
    assert.equal(canvas.y, topbar.y + topbar.height, `${vp.label}: canvas begins directly below topbar (y=${canvas.y})`);
    assert.equal(Math.round(hud.width), sl.side, `${vp.label}: HUD width matches studioLayout.side`);
    assert.equal(Math.round(canvas.width), vp.w - sl.side, `${vp.label}: canvas width = workspace - side`);
    assert(canvas.width >= 440, `${vp.label}: canvas width ${canvas.width} >= 440`);
    assert(canvas.height >= 260, `${vp.label}: canvas height ${canvas.height} >= 260`);
    const expectedBoardH = studioBoardShelf(1, false, true).height;
    assert(Math.abs(board.height - expectedBoardH) <= 2, `${vp.label}: docked panorama board height ${board.height} ≈ ${expectedBoardH}`);
    assert(Math.abs(hud.x - (canvas.x + canvas.width)) <= 1, `${vp.label}: HUD sits cleanly right of canvas`);

    // Topbar controls: all present, single row inside topbar bounds, strictly ordered, zero overlap
    let prevRight = -1;
    let prevId = '';
    for (const id of topbarOrder) {
      const box = res.boxes.get(id);
      assert(box, `${vp.label}: missing topbar control ${id}`);
      assert(box.width > 0 && box.height > 0, `${vp.label}: ${id} non-zero size (${box.width}×${box.height})`);
      assert(box.y >= topbar.y - 1 && box.y + box.height <= topbar.y + topbar.height + 1,
        `${vp.label}: ${id} inside single-row topbar (y=${box.y}..${box.y + box.height})`);
      assert(box.x >= prevRight - 0.5,
        `${vp.label}: ${id} (x=${box.x}) overlaps previous ${prevId} (right=${prevRight})`);
      assert(box.x + box.width <= vp.w + 0.5,
        `${vp.label}: ${id} overflows right edge (${box.x + box.width} > ${vp.w})`);
      prevRight = box.x + box.width;
      prevId = id;
    }
    const launcherBox = res.boxes.get('studio-call-launcher')!;
    assert(launcherBox.height >= 44 && launcherBox.width >= 44,
      `${vp.label}: studio-call-launcher touch target >=44×44 (${launcherBox.width}×${launcherBox.height})`);

    // Data status belongs to the refresh control and takes no space beside Call.
    const refresh = res.boxes.get('studio-refresh')!;
    const dot = res.boxes.get('studio-refresh-status');
    assert(dot && dot.width > 0 && dot.x >= refresh.x && dot.x + dot.width <= refresh.x + refresh.width,
      `${vp.label}: sync indicator inside refresh button`);
    assert(!res.boxes.has('studio-live-pill'), `${vp.label}: no separate latency badge`);

    // Zero-width text guard on every visible topbar text node
    const topbarTexts = res.texts.filter(t => t.y >= topbar.y && t.y < topbar.y + topbar.height);
    assert(topbarTexts.length >= 5, `${vp.label}: topbar labels rendered (${topbarTexts.length})`);
    for (const txt of topbarTexts) {
      assert(txt.width >= 10, `${vp.label}: topbar text "${txt.text}" must not clip to zero width (w=${txt.width})`);
    }
    console.log(
      `  [geom] ${vp.label}: canvas=${Math.round(canvas.width)}×${Math.round(canvas.height)}, ` +
      `hud=${Math.round(hud.width)}×${Math.round(hud.height)}, board=${Math.round(board.width)}×${Math.round(board.height)}, ` +
      `topbarEnd=${Math.round(prevRight)}/${vp.w}`,
    );
  }
});

test('English view tabs leave space to search and call in narrow workspaces', () => {
  setLanguagePreference('en');
  try {
    for (const [os, width] of [['android', 620], ['android', 704], ['web', 916]] as const) {
      const res = renderStudioViewport({ os, workspaceWidth: width, workspaceHeight: 560 });
      const bar = res.boxes.get('studio-topbar')!;
      const search = res.boxes.get('studio-top-search')!;
      const call = res.boxes.get('studio-call-launcher')!;
      const labels = res.texts.filter(t => t.y < bar.y + bar.height).map(t => t.text);
      assert(labels.includes(width < 820 ? 'Map' : 'Team map') && labels.includes('Call'), `${width}: tabs and Call visible`);
      assert(search.width > 0 && search.x + search.width <= call.x, `${width}: search stays left of Call`);
    }
  } finally {
    setLanguagePreference('zh');
  }
});

// ── 4. MobileNavRail syncs with StudioAppearance dark/light palette ──────────
test('MobileNavRail syncs rail surface, border, icons, labels and BrandMark mode with StudioAppearance when studio=true', () => {
  setThemeMode('light');
  glowEnabled = true;
  currentOs = 'android';
  const railTabs = [
    { key: 'agents', label: 'nav.agents', icon: 'chatbubbles-outline', iconActive: 'chatbubbles' },
    { key: 'studio', label: 'nav.room', icon: 'pulse-outline', iconActive: 'pulse' },
    { key: 'settings', label: 'nav.settings', icon: 'settings-outline', iconActive: 'settings' },
  ] as const;

  // Dark Studio while global app theme is Light + mobileGlowActive=true (the exact 12859.jpg bug!)
  const darkP = studioPalette('dark');
  capturedViews.length = 0;
  capturedIcons.length = 0;
  capturedBrandMarks.length = 0;
  capturedTexts.length = 0;
  renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: darkP },
      h(MobileNavRail, { tabs: railTabs, active: 'studio', onSelect: () => {}, insetLeft: 0, insetBottom: 0, showBrand: true, studio: true }),
    ),
  );
  const darkRail = capturedViews.find(v => v.testID === 'mobile-nav-rail')!;
  assert.equal(darkRail.style.backgroundColor, darkP.railBg);
  assert.equal(darkRail.style.borderRightColor, darkP.railBorder);
  assert.equal(capturedBrandMarks.at(-1)?.mode, 'dark');
  assert(capturedIcons.some(ic => ic.name === 'pulse' && ic.color === darkP.cyan), 'active studio icon uses darkP.cyan');
  assert(capturedIcons.some(ic => ic.name === 'chatbubbles-outline' && ic.color === darkP.textSecondary), 'inactive icon uses darkP.textSecondary');

  // Light Studio sync
  const lightP = studioPalette('light');
  capturedViews.length = 0;
  capturedIcons.length = 0;
  capturedBrandMarks.length = 0;
  renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: lightP },
      h(MobileNavRail, { tabs: railTabs, active: 'studio', onSelect: () => {}, insetLeft: 0, insetBottom: 0, showBrand: true, studio: true }),
    ),
  );
  const lightRail = capturedViews.find(v => v.testID === 'mobile-nav-rail')!;
  assert.equal(lightRail.style.backgroundColor, lightP.railBg);
  assert.equal(lightRail.style.borderRightColor, lightP.railBorder);
  assert.equal(capturedBrandMarks.at(-1)?.mode, 'light');

  // Non-studio page preserves mobileGlowActive() transparent rail & global palette
  capturedViews.length = 0;
  capturedBrandMarks.length = 0;
  renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: darkP },
      h(MobileNavRail, { tabs: railTabs, active: 'agents', onSelect: () => {}, insetLeft: 0, insetBottom: 0, showBrand: true, studio: false }),
    ),
  );
  const nonStudioRail = capturedViews.find(v => v.testID === 'mobile-nav-rail')!;
  assert.equal(nonStudioRail.style.backgroundColor, 'transparent');
  assert.equal(nonStudioRail.style.borderRightColor, colors.border + '66');
  assert.equal(capturedBrandMarks.at(-1)?.mode, undefined);
});

// ── 5. App.tsx shell wiring contract for lifted StudioAppearance ─────────────
test('App.tsx lifts useStudioAppearance to AppRoot and wires StudioAppearance.Provider + MobileNavRail studio sync', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const rootFn = app.slice(app.indexOf('function AppRoot('), app.indexOf('function DesktopWorkspace('));
  assert(rootFn.includes('const { palette: studioPalette, toggle: toggleStudio } = useStudioAppearance();'), 'AppRoot lifts useStudioAppearance');
  assert(rootFn.includes("const mobileStudioActive = Boolean(cfg && androidStudio && screen.name === 'studio');"), 'AppRoot computes mobileStudioActive');
  assert(rootFn.includes('<StudioAppearance.Provider value={studioPalette}>'), 'AppRoot wraps mobile shell in StudioAppearance.Provider');
  assert(rootFn.includes('studio={mobileStudioActive}'), 'AppRoot passes studio={mobileStudioActive} to MobileNavRail');
  assert(rootFn.includes('mobileStudioActive ? { backgroundColor: studioPalette.shellBg }'), 'AppRoot syncs SafeAreaView background with studioPalette.shellBg');
});

console.log(`\nSUMMARY: ${passed}/${passed + failed} passed`);
process.exit(failed ? 1 : 0);
