import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement as h, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HubConfig } from './api';
import type { CallSession } from './call-session';

const actions = new Map<string, () => void>();
function host({ children, testID, onPress }: { children?: ReactNode; testID?: string; onPress?: () => void }) {
  if (testID && onPress) actions.set(testID, onPress);
  return children ?? null;
}
let requests = 0;
let foreground = true;
mock.module('react-native', () => ({ Linking: {}, AppState: {}, Pressable: host, View: host, StyleSheet: { create: (s: unknown) => s } }));
mock.module('./chat-foreground', () => ({ chatForeground: () => foreground, useChatForeground: () => foreground }));
mock.module('./ui-text', () => ({ Text: host }));
mock.module('./theme', () => ({ colors: {}, radius: {}, onThemeChange: () => {} }));
mock.module('./icons', () => ({ Ionicons: host }));
mock.module('./i18n-react', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
mock.module('./mobile-call-camera', () => ({ bindMobileCamera: () => assert.fail('no lens at consent') }));
mock.module('expo-camera', () => ({ Camera: {
  async requestCameraPermissionsAsync() { requests++; return { granted: false, canAskAgain: false }; },
} }));
const { default: Preview } = await import('./MobileCallVideo');
let closed = 0;
function render(blocked?: string) {
  actions.clear();
  return renderToStaticMarkup(h(Preview, {
    cfg: {} as HubConfig, session: {} as CallSession, maxHeight: 200, blocked, onClose: () => closed++,
  }));
}
assert.match(render('upgrade Hub'), /upgrade Hub/);
assert.equal(actions.has('call-camera-allow'), false);
actions.get('call-camera-cancel')!();
assert.equal(closed, 1);
assert.match(render(), /call.video.info/);
assert.equal(requests, 0);
foreground = false;
actions.get('call-camera-allow')!();
assert.equal(requests, 0);
foreground = true;
actions.get('call-camera-allow')!();
assert.equal(requests, 1);
console.log('PASS: video consent, unsupported Hub, voice-only exit and foreground permission');
