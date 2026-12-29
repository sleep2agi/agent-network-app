// #6998 — exercise the phone row's real onPress, scoped grant and editor lifecycle.
// Only native surfaces and the Hub response are replaced. No device or network needed.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { act, createElement, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { setLanguagePreference } from './i18n';

const noop = () => null;
const doc = { addEventListener: noop };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: { document: doc, HTMLIFrameElement: class {} } });
const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: doc, addEventListener: noop } as unknown as Element);
type Control = { testID: string; label?: string; onPress?: () => void; onClose?: () => void };
const controls = new Map<string, Control>();
function capture(props: Control) {
  useLayoutEffect(() => {
    controls.set(props.testID, props);
    return () => { controls.delete(props.testID); };
  });
  return null;
}
mock.module('react-native', () => ({
  Platform: { OS: 'ios' }, StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844 }), Pressable: noop, View: noop,
}));
mock.module('./settings-kit', () => ({ SettingsRow: capture, SettingsGroup: noop }));
mock.module('./DialogFrame', () => ({ default: capture }));
mock.module('./AppSwitch', () => ({ AppSwitch: noop }));
mock.module('./ui-text', () => ({ Text: noop, TextInput: noop }));
mock.module('./icons', () => ({ Ionicons: noop }));

let grant: unknown = false;
mock.module('./app-fetch', () => ({ appFetch: async () => ({
  status: 200, json: async () => ({ ok: true, configured: false, enabled: false, can_manage: grant }),
}) }));
const { setActiveHubStorageConfig, refreshHubStorageConfig } = await import('./hub-storage');
const { HubStorageEntry } = await import('./HubStorageSettingsCard');
const cfg = { serverUrl: 'https://example.invalid', networkId: 'net', username: 'me', token: 'test' };
const row = () => controls.get('features-storage-entry');
const editor = () => controls.get('hub-storage');
async function update(value: unknown) {
  grant = value;
  await act(async () => { await refreshHubStorageConfig(cfg); });
}

await act(async () => { root.render(createElement(HubStorageEntry, { cfg, placement: 'features' })); });
assert.equal(controls.size, 0, 'unverified session');
await act(async () => { setActiveHubStorageConfig(cfg); });
assert.equal(controls.size, 0, 'non-admin');
await update('true');
assert.equal(controls.size, 0, 'malformed grant');
await update(true);
for (const [language, label] of [['zh', '文件中转'], ['en', 'File Relay']] as const) {
  await act(async () => { setLanguagePreference(language); });
  assert.equal(row()?.label, label);
  assert.equal(editor(), undefined);
  await act(async () => { row()!.onPress!(); });
  assert.ok(editor(), 'one press opens the shared storage editor');
  await act(async () => { editor()!.onClose!(); });
  assert.equal(editor(), undefined);
}
await act(async () => { row()!.onPress!(); });
await update(false);
assert.equal(controls.size, 0, 'revocation removes the row and its open editor');
await update(true);
assert.ok(row() && !editor(), 'a later grant cannot reopen the previous draft');
await act(async () => { root.unmount(); });
console.log('1/1 passed');
