// Exercise the exported client. The browser supplies synthetic mic PCM, the
// isolated Hub supplies a transcript and an actual task row. No external calls.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { ANDROID_UA, TEST_LOCALE, serveExport, initScript, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || findChromium() });
const out = process.env.SHOT_DIR;
if (out) mkdirSync(out, { recursive: true });

function fixture({ popout, theme, setup, denied, legacy }) {
  localStorage.setItem('theme_mode_v1', theme);
  if (popout) {
    const label = 'chat-5a5a5a5a';
    window.__TAURI_INTERNALS__.metadata = { currentWindow: { label }, currentWebview: { windowLabel: label } };
  }
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ ??= { unregisterListener() {} };
  const stats = window.callTest = { mic: 0, send: [], controls: [], transcribed: [], spoken: [], cancelled: 0 };
  navigator.mediaDevices.getUserMedia = async () => {
    stats.mic++;
    if (denied && stats.mic === 1) throw new DOMException('permission', 'NotAllowedError');
    const ctx = new AudioContext();
    const dest = ctx.createMediaStreamDestination();
    const source = ctx.createOscillator();
    const volume = ctx.createGain();
    volume.gain.value = 0;
    source.connect(volume);
    volume.connect(dest);
    source.start();
    window.talk = () => {
      volume.gain.setValueAtTime(0.4, ctx.currentTime);
      volume.gain.setValueAtTime(0, ctx.currentTime + 0.4);
    };
    window.micTrack = dest.stream.getAudioTracks()[0];
    Object.defineProperty(window.micTrack, 'label', { value: '示例麦克风' });
    return dest.stream;
  };
  let phrase;
  Object.defineProperty(window, 'speechSynthesis', { value: {
    getVoices: () => [],
    speak(p) { stats.spoken.push(p.text); phrase = p; p.onstart?.(); },
    cancel() { if (phrase) { stats.cancelled++; phrase = null; } },
  } });
  const text = '检查最新一次 Mac 构建的日志。';
  window.__routeOverride = (url, body, method) => {
    if (url.pathname === '/api/voice/config') return {
      ok: true, enabled: false, configured: false, voice_tasks_v1: !legacy, network_id: 'net-sweep',
      speech: { asr: setup ? null : { available: true, label: '示例语音', model: 'asr', host: 'example.test', revision: 'rev' }, tts: null },
    };
    if (method === 'POST' && url.pathname === '/api/voice/models') {
      const b = JSON.parse(body);
      stats.transcribed.push(b.audio?.length);
      return { ok: true, network_id: 'net-sweep', channel: 'asr', revision: 'rev', text: stats.send.length ? '只看最新一次。' : text };
    }
    if (method === 'POST' && url.pathname === '/api/voice/tasks') {
      stats.send.push(JSON.parse(body));
      return { ok: true, task_id: 'example-voice', voice_control_v1: true };
    }
    if (method === 'POST' && url.pathname === '/api/voice/control') {
      stats.controls.push(JSON.parse(body));
      return { ok: true, result: 'applied' };
    }
    if (url.pathname === '/api/tasks/example-voice') return {
      task: { network_id: 'net-sweep', task_id: 'example-voice', to_name: '示例-A', to_node_id: 'n_sweep_a',
        from_name: 'tester', status: stats.done ? 'replied' : 'running', stage: 'tool',
        consumed_at: new Date().toISOString(), thread_id: 'test-thread', turn_id: 'test-turn',
        result: stats.done ? '构建失败，签名证书过期。' : undefined },
    };
  };
}

async function run(name, width, height, { mobile, popout, mac, theme = 'light', setup, denied, legacy, plus } = {}) {
  const agent = mac ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64';
  const context = await browser.newContext({
    viewport: { width, height }, locale: TEST_LOCALE, colorScheme: theme,
    userAgent: mobile ? ANDROID_UA : 'Mozilla/5.0 (' + agent + ') AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
    isMobile: !!mobile, hasTouch: !!mobile,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  const id = key => page.getByTestId(key);
  const capture = async tag => {
    if (out) await page.screenshot({ path: out + '/' + name + '-' + tag + '.png' });
  };
  try {
    await page.addInitScript({ content:
      '(' + initScript.toString() + ')(' + JSON.stringify({ theme }) + ');' +
      '(' + fixture.toString() + ')(' + JSON.stringify({ theme, popout, setup, denied, legacy }) + ');' });
    await page.goto(web.url + (popout ? '?chat=' + encodeURIComponent('示例-A') + '&profile=p-sweep' : '?safeAreaSim=0,0,0,0'));
    if (!popout) {
      await page.waitForFunction(() => !!window.__anetLayoutSweep);
      await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '示例-A' }));
    }
    const input = page.locator('textarea[placeholder*="示例-A"]').first();
    await input.waitFor();
    const call = id('chat-header-call');
    const panel = id('agent-call');
    const draft = '稍后整理今天的任务';
    if (!mobile) await input.fill(draft);
    await call.waitFor();
    const box = await call.boundingBox();
    assert.ok(box.width >= 34 && box.x >= 0 && box.x + box.width <= width && box.y < 110, JSON.stringify(box));
    assert.equal(await call.getAttribute('aria-label'), '语音通话');
    if (plus) {
      await id('composer-plus').click();
      await id('composer-plus-call').click();
    } else await call.click();
    await panel.waitFor();
    if (setup) {
      await panel.getByText('还没启用语音识别').waitFor();
      await capture('setup');
      if (mobile) {
        await id('call-setup').click();
        await page.getByText('服务器语音服务', { exact: true }).first().waitFor();
        await page.getByText('API Key', { exact: true }).first().waitFor();
        await capture('voice-settings');
      } else await id('call-close').click();
    } else {
      await id('call-start').waitFor();
      await capture('consent');
      assert.equal(await page.evaluate(() => window.callTest.mic), 0);
      await id('call-start').click();
      if (denied) {
        await panel.getByText('设备无法使用麦克风').waitFor();
        assert.equal(await id('call-hangup').count(), 0);
        await id('call-retry').click();
        await id('call-start').click();
        await id('call-hangup').waitFor();
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForFunction(() => window.micTrack.readyState === 'ended');
        await page.evaluate(() => {
          delete document.visibilityState;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await panel.getByText('通话已暂停').waitFor();
        await capture('paused');
        await id('call-close').click();
      } else if (legacy) {
        await id('call-cut').click();
        await page.evaluate(() => window.talk());
        await id('call-edit').waitFor();
        assert.equal(await id('call-send').count(), 0);
        await capture('held');
        await id('call-edit').click();
        await page.waitForFunction(() => window.micTrack.readyState === 'ended');
      } else {
        await id('call-cut').click();
        await id('call-mic').click();
        await panel.getByText('麦克风已静音').waitFor();
        await id('call-mic').click();
        await page.evaluate(() => window.talk());
        await id('call-send').waitFor();
        await id('call-caption').filter({ hasText: '播完后说' }).waitFor();
        await capture('review');
        assert.equal(await page.evaluate(() => window.callTest.send.length), 0);
        await id('call-send').click();
        await id('call-task').getByText('正在使用工具').waitFor();
        await capture('active');
        await id('call-toggle').click();
        assert.equal(await id('call-caption').count(), 0);
        await capture('collapsed');
        await id('call-toggle').click();
        await id('call-cut').click();
        await page.evaluate(() => window.talk());
        await id('call-send').getByText('追加').waitFor();
        await capture('follow-up');
        await id('call-send').click();
        await id('call-caption').filter({ hasText: '已追加到当前任务。' }).waitFor();
        await id('call-stop-task').click();
        await id('call-stop-confirm').waitFor();
        assert.equal(await id('call-task-subject').innerText(), '检查最新一次 Mac 构建的日志。');
        const subject = await id('call-task-subject').boundingBox();
        const button = await id('call-stop-confirm').boundingBox();
        assert.ok(subject.y + subject.height < button.y && button.x + button.width <= width && button.y + button.height <= height);
        await capture('confirm-stop');
        await id('call-keep').click();
        await page.evaluate(() => { window.callTest.done = true; });
        // The regular poll may finish before the next browser action.
        await id('call-status').click({ timeout: 1200 }).catch(async e => {
          if (await id('call-status').isVisible()) throw e;
        });
        await page.waitForFunction(() => window.callTest.spoken.includes('构建失败，签名证书过期。'));
        await capture('reply');
        await id('call-hangup').click();
        await page.waitForFunction(() => window.micTrack.readyState === 'ended');
      }
    }
    await panel.waitFor({ state: 'detached' });
    if (!mobile) assert.equal(await input.inputValue(), legacy ? draft + '\n检查最新一次 Mac 构建的日志。' : draft);
    const stats = await page.evaluate(() => window.callTest);
    assert.equal(stats.mic, setup ? 0 : denied ? 2 : 1);
    assert.equal(stats.send.length, setup || denied || legacy ? 0 : 1);
    if (legacy) assert.equal(stats.controls.length, 0);
    if (!setup && !denied && !legacy) {
      assert.ok(stats.cancelled >= 1);
      assert.equal(stats.transcribed.length, 2);
      assert.ok(stats.transcribed.every(size => size > 20000));
      assert.equal(stats.controls.length, 1);
      assert.equal(stats.controls[0].task_id, 'example-voice');
      assert.equal(stats.controls[0].turn_id, 'test-turn');
      assert.equal(stats.controls[0].operation, 'steer');
      assert.equal(stats.send[0].task, '检查最新一次 Mac 构建的日志。');
      assert.equal(stats.send[0].network_id, 'net-sweep');
      assert.equal(stats.send[0].meta.voice_target_id, 'n_sweep_a');
      assert.ok(stats.send[0].meta.client_request_id);
    }
    assert.deepEqual(errors, []);
    console.log('PASS', name);
  } catch (error) {
    await capture('failure');
    console.error(name, errors, await page.evaluate(() => window.callTest));
    throw error;
  } finally { await context.close(); }
}

try {
  await run('windows', 1430, 890);
  await run('mac', 910, 610, { mac: true, theme: 'dark' });
  await run('windows-popout', 580, 620, { popout: true, setup: true });
  await run('mac-popout', 530, 560, { popout: true, mac: true, theme: 'dark', denied: true });
  await run('old-hub', 1000, 720, { legacy: true });
  await run('phone-setup', 390, 844, { mobile: true, setup: true });
  await run('phone', 390, 844, { mobile: true, plus: true });
  await run('compact', 340, 660, { mobile: true, theme: 'dark' });
} finally {
  await browser.close();
  web.close();
}
