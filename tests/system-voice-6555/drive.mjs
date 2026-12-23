// ANet #6555 browser regression: macOS WebKit voice ranking (Eddy before Tingting/Siri),
// async voiceschanged, settings voice picker + persistence + preview + fallback, and call output label.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { ANDROID_UA, serveExport, initScript, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || findChromium() });
const out = process.env.SHOT_DIR || process.env.OUT;
if (out) mkdirSync(out, { recursive: true });

function speechStub({ asyncVoices = false, presetVoice = '' } = {}) {
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ ??= { unregisterListener() {} };
  if (presetVoice) localStorage.setItem('voice_system_tts_v1', presetVoice);
  const voices = [
    { voiceURI: 'com.apple.eloquence.zh-CN.Eddy', name: 'Eddy (中文（中国大陆）)', lang: 'zh-CN', localService: true, default: true },
    { voiceURI: 'com.apple.eloquence.zh-CN.Flo', name: 'Flo (中文（中国大陆）)', lang: 'zh-CN', localService: true, default: false },
    { voiceURI: 'com.apple.eloquence.zh-CN.Grandma', name: 'Grandma (中文（中国大陆）)', lang: 'zh-CN', localService: true, default: false },
    { voiceURI: 'com.apple.eloquence.zh-CN.Reed', name: 'Reed (中文（中国大陆）)', lang: 'zh-CN', localService: true, default: false },
    { voiceURI: 'com.apple.voice.compact.zh-CN.Tingting', name: 'Tingting', lang: 'zh-CN', localService: true, default: false },
    { voiceURI: 'com.apple.voice.compact.zh-TW.Meijia', name: 'Meijia', lang: 'zh-TW', localService: true, default: false },
    { voiceURI: 'com.apple.voice.compact.zh-HK.Sinji', name: 'Sinji', lang: 'zh-HK', localService: true, default: false },
    { voiceURI: 'com.apple.ttsbundle.siri_Yu-Shu_zh-CN_compact', name: 'Siri (中文（中国大陆）)', lang: 'zh-CN', localService: true, default: false },
    { voiceURI: 'com.apple.voice.enhanced.zh-CN.Tingting', name: 'Tingting (Enhanced)', lang: 'zh-CN', localService: true, default: false },
  ];
  let ready = !asyncVoices;
  let scheduled = false;
  const listeners = new Set();
  const spoken = window.__voice6555Spoken = [];
  window.SpeechSynthesisUtterance = class {
    constructor(text = '') {
      this.text = String(text);
      this.lang = '';
      this.voice = null;
      this.onstart = null;
      this.onend = null;
      this.onerror = null;
    }
  };
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      getVoices() {
        if (!ready && !scheduled) {
          scheduled = true;
          setTimeout(() => {
            ready = true;
            for (const fn of [...listeners]) fn(new Event('voiceschanged'));
          }, 60);
        }
        return ready ? voices : [];
      },
      addEventListener(ev, fn) { if (ev === 'voiceschanged') listeners.add(fn); },
      removeEventListener(ev, fn) { if (ev === 'voiceschanged') listeners.delete(fn); },
      speak(u) {
        spoken.push({ text: u.text, lang: u.lang, voiceURI: u.voice?.voiceURI || null, name: u.voice?.name || null });
        u.onstart?.();
        setTimeout(() => u.onend?.(), 30);
      },
      cancel() {},
    },
  });
  window.__routeOverride = (url) => {
    if (url.pathname === '/api/voice/models') return {
      ok: true, network_id: 'net-sweep', channel: 'asr', revision: 'rev', text: '检查构建。',
    };
    if (url.pathname === '/api/voice/tasks') return { ok: true, task_id: 'voice-6555' };
    if (url.pathname === '/api/tasks/voice-6555') return { task: {
      task_id: 'voice-6555', network_id: 'net-sweep', from_name: 'tester',
      to_name: '示例-A', to_node_id: 'n_sweep_a', status: 'replied', result: '构建通过。',
    } };
    if (url.pathname === '/api/voice/config') {
      return {
        ok: true, enabled: false, configured: false, voice_tasks_v1: true, network_id: 'net-sweep',
        speech: { asr: { available: true, label: '示例语音', model: 'asr', host: 'example.test', revision: 'rev' }, tts: null },
      };
    }
  };
}

async function testSettingsDesktop() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__.metadata = { currentWindow: { label: 'settings' }, currentWebview: { windowLabel: 'settings', label: 'settings' } };
  });
  await page.addInitScript(speechStub, { asyncVoices: true });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0&settings=1&category=voice`);
  await page.getByRole('button', { name: '设置分类 语音输入' }).click({ timeout: 20000 });
  const select = page.getByTestId('voice-system-select');
  await select.waitFor({ timeout: 10000 });
  await page.waitForFunction(() => (document.querySelector('[data-testid="voice-system-select-value"]')?.textContent || '').includes('婷婷（增强版）'));
  await select.click();
  const menu = page.getByTestId('voice-system-select-menu');
  await menu.waitFor({ timeout: 4000 });
  const labels = (await menu.locator('[data-testid$="-label"]').allInnerTexts()).map(s => s.trim());
  assert.ok(labels[0].includes('自动推荐 · 婷婷（增强版）'), JSON.stringify(labels));
  assert.deepEqual(labels.slice(1), ['婷婷（增强版）', 'Siri', '婷婷', '美佳 · zh-TW', '善怡 · zh-HK']);
  assert.ok(labels.every(l => !/Eddy|Flo|Grandma|Reed/i.test(l)), 'novelty voices must be hidden');
  if (out) await page.screenshot({ path: `${out}/settings-desktop-menu.png` });
  await menu.getByText('Siri', { exact: true }).click();
  await page.waitForFunction(() => localStorage.getItem('voice_system_tts_v1') === 'com.apple.ttsbundle.siri_Yu-Shu_zh-CN_compact');
  await page.getByTestId('voice-system-preview').click();
  await page.waitForFunction(() => window.__voice6555Spoken.length === 1);
  const first = await page.evaluate(() => window.__voice6555Spoken[0]);
  assert.equal(first.voiceURI, 'com.apple.ttsbundle.siri_Yu-Shu_zh-CN_compact');
  if (out) await page.screenshot({ path: `${out}/settings-desktop-selected.png` });
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log('PASS settings-desktop');
}

async function testSettingsFallbackAndPhone() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'zh-CN', userAgent: ANDROID_UA, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(speechStub, { asyncVoices: false, presetVoice: 'com.apple.removed.voice' });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.getByText('示例-A', { exact: true }).first().waitFor({ timeout: 20000 });
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'settings' }));
  await page.getByTestId('settings-row-voice').click();
  await page.getByTestId('voice-system-group').waitFor({ timeout: 8000 });
  await page.getByText('上次选中的音色当前不可用，已自动切换为推荐音色。').waitFor({ timeout: 5000 });
  await page.getByTestId('voice-system-preview').click();
  await page.waitForFunction(() => window.__voice6555Spoken.length === 1);
  const spoken = await page.evaluate(() => window.__voice6555Spoken[0]);
  assert.equal(spoken.voiceURI, 'com.apple.voice.enhanced.zh-CN.Tingting');
  if (out) await page.screenshot({ path: `${out}/settings-phone-fallback.png` });
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log('PASS settings-phone-fallback');
}

async function testCallOutputLabel(presetVoice, expectedLabel, expectedUri, tag) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', colorScheme: 'dark' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(initScript, { theme: 'dark' });
  await page.addInitScript(speechStub, { asyncVoices: true, presetVoice });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ac = new AudioContext();
      const dest = ac.createMediaStreamDestination();
      const osc = ac.createOscillator();
      const g = ac.createGain();
      g.gain.value = 0;
      osc.connect(g); g.connect(dest); osc.start();
      window.sayLine = () => {
        g.gain.setValueAtTime(0.4, ac.currentTime);
        g.gain.setValueAtTime(0, ac.currentTime + 0.4);
      };
      return dest.stream;
    };
  });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '示例-A' }));
  await page.locator('textarea[placeholder*="示例-A"]').first().waitFor();
  assert.equal(await page.getByTestId('chat-header-call').count(), 0);
  await page.evaluate(() => window.dispatchEvent(new Event('anet:open-agent-call')));
  const panel = page.getByTestId('agent-call');
  await page.getByTestId('call-start').waitFor({ timeout: 10000 });
  await panel.getByText(expectedLabel).waitFor({ timeout: 5000 });
  if (out) await page.screenshot({ path: `${out}/call-${tag}.png` });
  await page.getByTestId('call-start').click();
  // Connection and dispatch are quiet. Verify the selected voice on the reply.
  await page.getByTestId('call-hangup').waitFor();
  await page.evaluate(() => window.sayLine());
  await page.waitForFunction(() => window.__voice6555Spoken.length >= 1, null, { timeout: 10000 });
  const first = await page.evaluate(() => window.__voice6555Spoken[0]);
  assert.equal(first.text, '构建通过。');
  assert.equal(first.voiceURI, expectedUri);
  await page.getByTestId('call-hangup').click();
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log('PASS call-' + tag);
}

try {
  await testSettingsDesktop();
  await testSettingsFallbackAndPhone();
  await testCallOutputLabel('', '朗读 · 系统语音 · 婷婷（增强版）', 'com.apple.voice.enhanced.zh-CN.Tingting', 'auto');
  await testCallOutputLabel('com.apple.ttsbundle.siri_Yu-Shu_zh-CN_compact', '朗读 · 系统语音 · Siri', 'com.apple.ttsbundle.siri_Yu-Shu_zh-CN_compact', 'siri');
} finally {
  await browser.close();
  web.close();
}
