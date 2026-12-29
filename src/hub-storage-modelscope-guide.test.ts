// ModelScope config guide interaction test: switches repoType (dataset <-> model),
// verifies dynamic create-repo URL & label, token URL & label, and openExternal invocation.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { act, createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { setLanguagePreference } from './i18n';

const noop = () => null;
const doc = { addEventListener: noop };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: { document: doc, HTMLIFrameElement: class {} } });
const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: doc, addEventListener: noop } as unknown as Element);

type Captured = {
  testID?: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  children?: ReactNode;
};
const controls = new Map<string, Captured>();
const texts = new Map<string, string>();
const openedUrls: string[] = [];

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node && typeof node === 'object' && 'props' in (node as any)) return extractText((node as any).props?.children);
  return '';
}

function CapturePressable(props: Captured) {
  useLayoutEffect(() => {
    if (props.testID) controls.set(props.testID, props);
    return () => { if (props.testID) controls.delete(props.testID); };
  });
  return props.children ?? null;
}
function CaptureText(props: { testID?: string; children?: ReactNode }) {
  useLayoutEffect(() => {
    if (props.testID) texts.set(props.testID, extractText(props.children));
    return () => { if (props.testID) texts.delete(props.testID); };
  });
  return null;
}
function PassThrough({ children }: { children?: ReactNode }) { return children ?? null; }

mock.module('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 800, height: 700 }),
  Pressable: CapturePressable,
  View: PassThrough,
}));
mock.module('./settings-kit', () => ({ SettingsRow: CapturePressable, SettingsGroup: PassThrough }));
mock.module('./DialogFrame', () => ({ default: PassThrough }));
mock.module('./AppSwitch', () => ({ AppSwitch: noop }));
mock.module('./ui-text', () => ({ Text: CaptureText, TextInput: noop }));
mock.module('./icons', () => ({ Ionicons: noop }));
mock.module('./open-external', () => ({
  openExternal: async (url: string) => { openedUrls.push(url); return true; },
}));
mock.module('./app-fetch', () => ({
  appFetch: async () => ({
    status: 200,
    json: async () => ({
      ok: true,
      configured: false,
      enabled: false,
      can_manage: true,
      vault_ready: true,
      provider: 's3',
    }),
  }),
}));

const { setActiveHubStorageConfig, refreshHubStorageConfig } = await import('./hub-storage');
const { HubStorageEntry } = await import('./HubStorageSettingsCard');

const cfg = { serverUrl: 'https://hub.example.test', networkId: 'net_ms', username: 'admin', token: 'utok_test' };
setLanguagePreference('zh');
await act(async () => {
  setActiveHubStorageConfig(cfg);
  await refreshHubStorageConfig(cfg, { force: true });
});
await act(async () => { root.render(createElement(HubStorageEntry, { cfg, placement: 'server' })); });
await act(async () => { controls.get('server-storage-entry')!.onPress!(); });

// Select ModelScope provider
await act(async () => { controls.get('hub-storage-provider-modelscope')!.onPress!(); });

// Default repoType = dataset -> datasets/create
assert.ok(texts.get('hub-storage-ms-repo-guide')?.includes('modelscope.cn'), 'repoId guide renders zh path');
assert.ok(texts.get('hub-storage-ms-token-guide')?.includes('Access Token'), 'token guide renders zh path');
assert.equal(controls.get('hub-storage-ms-repo-link')?.accessibilityLabel, '前往创建私有数据集 ↗');
assert.equal(controls.get('hub-storage-ms-token-link')?.accessibilityLabel, '前往获取 Access Token ↗');

await act(async () => { controls.get('hub-storage-ms-repo-link')!.onPress!(); });
assert.equal(openedUrls.at(-1), 'https://modelscope.cn/datasets/create');

// Switch repoType -> model -> models/create
await act(async () => { controls.get('hub-storage-repotype-model')!.onPress!(); });
assert.equal(controls.get('hub-storage-ms-repo-link')?.accessibilityLabel, '前往创建私有模型 ↗');
await act(async () => { controls.get('hub-storage-ms-repo-link')!.onPress!(); });
assert.equal(openedUrls.at(-1), 'https://modelscope.cn/models/create');

// Switch back to dataset -> datasets/create
await act(async () => { controls.get('hub-storage-repotype-dataset')!.onPress!(); });
assert.equal(controls.get('hub-storage-ms-repo-link')?.accessibilityLabel, '前往创建私有数据集 ↗');

// Click Access Token link -> my/myaccesstoken
await act(async () => { controls.get('hub-storage-ms-token-link')!.onPress!(); });
assert.equal(openedUrls.at(-1), 'https://modelscope.cn/my/myaccesstoken');

// Switch to S3 -> ModelScope guides/links disappear cleanly
await act(async () => { controls.get('hub-storage-provider-s3')!.onPress!(); });
assert.equal(controls.get('hub-storage-ms-repo-link'), undefined);
assert.equal(controls.get('hub-storage-ms-token-link'), undefined);

await act(async () => { root.unmount(); });
console.log('PASS: ModelScope guide links switch dynamically between dataset/model and open exact URLs via openExternal');
