// Exercise the exported client. The browser supplies synthetic mic PCM, the
// isolated Hub supplies a transcript and an actual task row. No external calls.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { ANDROID_UA, TEST_LOCALE, serveExport, initScript, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || findChromium() });
const out = process.env.SHOT_DIR || process.env.OUT;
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
  window.finishPlayback = () => { phrase?.onend?.(); phrase = null; };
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
      return { ok: true, network_id: 'net-sweep', channel: 'asr', revision: 'rev',
        text: stats.nextText ?? (stats.send.length ? '只看最新一次。' : text) };
    }
    if (method === 'POST' && url.pathname === '/api/voice/tasks') {
      stats.send.push(JSON.parse(body));
      if (stats.lost) return { ok: false, __status: 503 };
      if (stats.queue) return { ok: true, task_id: 'job-' + stats.send.length, queued: stats.send.length > 1 };
      return { ok: true, task_id: 'example-voice', voice_control_v1: true };
    }
    if (stats.queue && url.pathname.startsWith('/api/tasks/job-')) {
      const index = Number(url.pathname.at(-1)) - 1;
      const done = stats.completed > index;
      return { task: { task_id: 'job-' + (index + 1), network_id: 'net-sweep', from_name: 'tester',
        to_name: '示例-A', to_node_id: 'n_sweep_a', content: stats.send[index].task,
        status: done ? 'replied' : index ? 'queued' : 'running',
        consumed_at: !index || done ? new Date().toISOString() : undefined,
        result: done ? (index ? '第二条已完成。' : '第一条已完成。') : undefined } };
    }
    if (method === 'POST' && url.pathname === '/api/voice/control') {
      stats.controls.push(JSON.parse(body));
      return { ok: true, result: 'applied' };
    }
    if (url.pathname === '/api/tasks/example-voice') {
      const task = { network_id: 'net-sweep', task_id: 'example-voice', to_name: '示例-A', to_node_id: 'n_sweep_a',
        from_name: 'tester', status: stats.done ? 'replied' : 'running', stage: 'tool',
        content: stats.send[0].task, created_at: new Date().toISOString(),
        consumed_at: new Date().toISOString(), thread_id: 'test-thread', turn_id: 'test-turn',
        result: stats.done ? '构建失败，签名证书过期。' : undefined };
      if (stats.done) {
        // A long call can be separated from its reply by a full chat page.
        window.__chatTasksPaged = true;
        const newer = Array.from({ length: stats.newer || 0 }, (_, i) => ({
          ...task, task_id: 'newer-' + i, content: '其他任务 ' + i, result: '完成。',
          created_at: new Date(Date.now() + i + 1).toISOString(),
        }));
        window.__chatTasksFixture = [...newer, task];
      }
      return { task };
    }
  };
}

async function run(name, width, height, { mobile, popout, mac, theme = 'light', setup, denied, legacy, plus, english, reduced,
  multiline = false, topInset = 0, fold, lost, auto } = {}) {
  const agent = mac ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64';
  const context = await browser.newContext({
    viewport: { width, height }, locale: english ? 'en-US' : TEST_LOCALE, colorScheme: theme,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    userAgent: mobile ? ANDROID_UA : 'Mozilla/5.0 (' + agent + ') AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
    isMobile: !!mobile, hasTouch: !!mobile,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(12000);
  const id = key => page.getByTestId(key);
  const tr = (zh, en) => english ? en : zh;
  const phone = mobile && height >= 480 && width < 610;
  // Check before any click. Playwright otherwise scrolls a clipped button into view.
  const controls = async (...names) => {
    const failures = await id('agent-call').evaluate((root, keys) => {
      const panel = root.getBoundingClientRect();
      return keys.filter(key => {
        const el = root.querySelector('[data-testid="call-' + key + '"]');
        if (!el) return true;
        const b = el.getBoundingClientRect();
        if ([...el.querySelectorAll('div,span')].some(child => child.clientWidth &&
          child.scrollWidth > child.clientWidth && getComputedStyle(child).textOverflow === 'ellipsis')) return true;
        return b.width < 44 || b.height < 44 || b.left < 0 || b.right > innerWidth ||
          b.top < Math.max(0, panel.top) || b.bottom > Math.min(innerHeight, panel.bottom) ||
          !el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
      });
    }, names);
    assert.deepEqual(failures, [], name + ': clipped or unreachable controls ' + failures.join(', '));
  };
  const capture = async tag => {
    if (out) await page.screenshot({ path: out + '/' + name + '-' + tag + '.png' });
  };
  try {
    await page.addInitScript({ content:
      '(' + initScript.toString() + ')(' + JSON.stringify({ theme }) + ');' +
      '(' + fixture.toString() + ')(' + JSON.stringify({ theme, popout, setup, denied, legacy }) + ');' });
    await page.goto(web.url + (popout ? '?chat=' + encodeURIComponent('示例-A') + '&profile=p-sweep' : '?safeAreaSim=' + topInset + ',0,0,0'));
    if (!popout) {
      await page.waitForFunction(() => !!window.__anetLayoutSweep);
      await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '示例-A' }));
    }
    const input = page.locator('textarea[placeholder*="示例-A"]').first();
    await input.waitFor();
    const call = id('chat-header-call');
    const panel = id('agent-call');
    const draft = multiline ? '保留草稿\n第二行\n第三行\n第四行\n第五行' : mobile ? '' : '稍后整理今天的任务';
    if (draft) await input.fill(draft);
    if (mobile) {
      assert.equal(await call.count(), 0, 'mobile uses the bottom + call entry');
      await id('composer-plus').click();
      const plusCall = id('composer-plus-call');
      await plusCall.waitFor();
      const box = await plusCall.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, JSON.stringify(box));
      assert.equal(await plusCall.getAttribute('aria-label'), tr('语音通话', 'Voice call'));
      await plusCall.click();
    } else {
      await call.waitFor();
      assert.equal(await call.getAttribute('aria-label'), tr('语音通话', 'Voice call'));
      await call.click();
    }
    if (process.argv.includes('--hold')) {
      const control = key => id((mobile ? 'call-fs-' : 'call-') + key);
      const reachable = async button => {
        await button.waitFor();
        const b = await button.boundingBox();
        assert.ok(b && b.height >= 44 && b.width >= 44 && b.y >= 0 && b.y + b.height <= height &&
          b.x >= 0 && b.x + b.width <= width, name + ': unreachable ' + JSON.stringify(b));
        assert.ok(await button.evaluate(el => {
          const r = el.getBoundingClientRect();
          return [r.top + 2, r.bottom - 2].every(y => el.contains(document.elementFromPoint(r.x + r.width / 2, y)));
        }), name + ': control covered by the dock');
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      const pickup = id('call-hold-mode');
      const mic = id('call-hold-button');
      await reachable(pickup);
      await pickup.click();
      await reachable(control('start'));
      await capture('ready');
      assert.equal(await page.evaluate(() => window.callTest.mic), 0);
      await control('start').click();
      await reachable(mic);
      const speak = async () => {
        await page.evaluate(() => window.talk());
        // 400 ms synthetic speech + the VAD's normal end of utterance window.
        await page.waitForTimeout(1150);
      };
      const untouched = async () => assert.deepEqual(await page.evaluate(() => {
        const t = window.callTest;
        return [t.transcribed.length, t.controls.length, t.send.length];
      }), [0, 0, 0]);
      await speak();
      await untouched();
      const touch = mobile && await context.newCDPSession(page);
      const pt = await reachable(mic);
      if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
      else { await page.mouse.move(pt.x, pt.y); await page.mouse.down(); }
      await speak();
      await untouched();
      await capture('holding');
      if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      else await page.mouse.up();
      await reachable(control('send'));
      if (mobile) {
        const caption = await id('call-fullscreen-caption').boundingBox();
        assert.ok(caption && caption.width > 120, name + ': transcript squeezed ' + JSON.stringify(caption));
      }
      await capture('draft');
      assert.deepEqual(await page.evaluate(() => [window.callTest.transcribed.length, window.callTest.send.length]), [1, 0]);
      await control('send').click();
      await page.waitForFunction(() => window.callTest.send.length === 1);
      await control('hangup').click();
      assert.deepEqual(errors, []);
      console.log(name + ': no ambient pickup, one draft on release and one explicit send');
      return;
    }
    // Phones and the narrow main window open fullscreen. Exercise the real
    // minimize path first. Desktop popouts start directly in the inline bar.
    if (mobile || (!popout && width < 860)) await id('call-minimize-to-bar').click();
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
      assert.equal(await id('call-grok').count(), 0);
      assert.equal(await id('call-standard').count(), 0);
      if (width === 375) {
        await controls('settings', 'start');
        const settings = await id('call-settings').boundingBox();
        const start = await id('call-start').boundingBox();
        assert.equal(settings.y, start.y);
        assert.ok(start.x - (settings.x + settings.width) <= 12);
      }
      await capture('consent');
      assert.equal(await page.evaluate(() => window.callTest.mic), 0);
      if (!denied && !legacy) {
        assert.equal(await id('call-manual').getAttribute('aria-checked'), 'false');
        if (!auto) await id('call-manual').click();
      }
      await id('call-start').click();
      if (!denied) await id('call-hangup').waitFor();
      if (denied) {
        await panel.getByText('设备无法使用麦克风').waitFor();
        assert.equal(await id('call-hangup').count(), 0);
        await id('call-retry').click();
        await id('call-start').click();
        await id('call-hangup').waitFor();
        // #6657: background / hidden window must keep an active voice call alive instead of pausing it.
        await page.evaluate(() => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForTimeout(200);
        assert.equal(await page.evaluate(() => window.micTrack.readyState), 'live');
        assert.equal(await id('call-hangup').isVisible(), true);
        assert.equal(await panel.getByText('通话已暂停').count(), 0);
        await page.evaluate(() => {
          delete document.visibilityState;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => window.micTrack.readyState), 'live');
        assert.equal(await id('call-hangup').isVisible(), true);
        await capture('paused');
        await id('call-hangup').click();
        await page.waitForFunction(() => window.micTrack.readyState === 'ended');
      } else if (auto) {
        const say = text => page.evaluate(text => { window.callTest.nextText = text; window.talk(); }, text);
        const text = auto === 'queue'
          ? '请核对今天的排产表，按工序汇总夜班的实际用时，列出异常项目、负责人和处理进度，再整理成明天晨会可以直接使用的日报。'
          : '呃，你看看现在整个项目的情况是什么样子啊？';
        const next = '再说说今天还有哪些问题。';
        const send = id('call-send');
        const transcript = id('call-transcript');
        await page.evaluate(queue => { window.callTest.queue = queue; }, auto === 'queue');
        if (auto === 'undo') {
          await say('撤回这句。');
          await send.waitFor();
          await id('call-discard').click();
          await say('我要改口。');
          await id('call-retake').click();
          await page.waitForTimeout(1600);
          await say('替换成第二句。');
          await transcript.filter({ hasText: '替换成第二句' }).waitFor();
          await say('不用发了。');
          await transcript.waitFor({ state: 'detached' });
        }
        await say(text);
        await send.getByText('立即发送').waitFor();
        await controls('send', 'retake', 'discard', 'hangup');
        assert.equal(await page.evaluate(() => window.callTest.send.length), 0);
        await capture('grace');
        if (auto === 'undo') {
          await say(next);
          await transcript.filter({ hasText: next }).waitFor();
          assert.ok((await transcript.innerText()).includes(text));
          await capture('combined');
          await send.click();
          await page.waitForFunction(() => window.callTest.send.length === 1, null, { timeout: 1200 });
          await page.waitForTimeout(1650);
        } else {
          await page.waitForFunction(() => window.callTest.send.length === 1);
          if (auto === 'steer') await id('call-stop-task').waitFor();
          else await id('call-task').getByText('已接手', { exact: false }).waitFor();
          if (phone) {
            await controls('task', 'options', 'mic', 'speaker', 'hangup');
            assert.ok((await panel.boundingBox()).height <= 140, 'Leave the chat visible below a live call');
            assert.equal(await id('call-manual').count(), 0);
            await capture('summary');
            await id('call-task').click();
            await controls('manual', 'status');
            const subject = id('call-task-subject');
            assert.equal(await subject.innerText(), text);
            assert.ok(await subject.evaluate(el => el.scrollHeight <= el.clientHeight + 1),
              'Opening details must reveal the entire task title');
            assert.equal(await id('call-options').getAttribute('aria-expanded'), 'true');
            await id('call-options').click();
            assert.equal(await id('call-options').getAttribute('aria-expanded'), 'false');
            assert.equal(await page.evaluate(() => window.callTest.send.length), 1);
          }
          await say(next);
          await id('call-caption').filter({ hasText: auto === 'queue' ? '将排队发送' : '即将追加' }).waitFor();
          await controls('send', 'discard', 'retake');
          assert.ok(await send.isEnabled());
          assert.doesNotMatch(await panel.innerText(), /未发送|请在聊天中确认/);
          await capture('follow');
          if (auto === 'steer') {
            await page.waitForFunction(() => window.callTest.controls.length === 1);
            assert.equal(await page.evaluate(() => window.callTest.controls[0].operation), 'steer');
            assert.equal(await page.evaluate(() => window.callTest.controls[0].text), next);
          } else {
            await id('call-task').getByText(/已排队/).waitFor();
            await capture('queued');
            assert.deepEqual(await page.evaluate(() => window.callTest.spoken), []);
            for (const count of [1, 2]) {
              await page.evaluate(n => { window.callTest.completed = n; }, count);
              await page.waitForFunction(n => window.callTest.spoken.length === n, count);
              await capture('reply-' + count);
              await page.evaluate(() => window.finishPlayback());
            }
            assert.equal(await id('call-task-subject').innerText(), next);
          }
        }
        const trace = await page.evaluate(() => window.callTest);
        assert.deepEqual(trace.spoken, auto === 'queue' ? ['第一条已完成。', '第二条已完成。'] : []);
        assert.deepEqual(trace.send.map(r => r.task), auto === 'queue' ? [text, next] : [auto === 'undo' ? text + '\n' + next : text]);
        assert.equal(new Set(trace.send.map(r => r.meta.client_request_id)).size, trace.send.length);
        assert.equal(trace.controls.length, auto === 'steer' ? 1 : 0);
        await id('call-hangup').click();
        await page.waitForFunction(() => window.micTrack.readyState === 'ended');
      } else if (fold || lost) {
        await page.evaluate(() => { window.originalTrack = window.micTrack; window.talk(); });
        const transcript = id('call-transcript');
        await id('call-send').waitFor();
        const original = await transcript.innerText();
        const checkFold = async (w, h, expected, sent) => {
          await page.setViewportSize({ width: w, height: h });
          await id('android-two-pane').waitFor({ state: w >= 700 ? 'visible' : 'detached' });
          await transcript.filter({ hasText: expected }).waitFor();
          await controls('hangup', 'send', 'retake');
          assert.equal(await input.inputValue(), draft);
          assert.deepEqual(await page.evaluate(() => [window.originalTrack === window.micTrack,
            window.micTrack.readyState, window.callTest.mic, window.callTest.send.length, window.callTest.controls.length]),
          [true, 'live', 1, sent, 0]);
          await capture('width-' + w);
        };
        if (fold) {
          await id('call-retake').click();
          assert.equal(await id('call-send').count(), 0);
          await id('call-retake-cancel').click();
          assert.equal(await transcript.innerText(), original);
          await id('call-retake').click();
          await id('call-mic').click();
          assert.equal(await transcript.innerText(), original);
          assert.ok(await id('call-retake').isDisabled());
          await checkFold(700, 820, '检查最新一次', 0);
          await id('call-mic').click();
          await id('call-retake').click();
          await page.evaluate(() => { window.callTest.nextText = '检查 Windows 构建。'; window.talk(); });
          await id('call-send').waitFor();
          assert.doesNotMatch(await transcript.innerText(), /Mac/);
          await checkFold(699, 820, '检查 Windows 构建。', 0);
        } else await page.evaluate(() => { window.callTest.lost = true; });
        await id('call-send').click();
        if (fold) {
          if (await id('call-options').isVisible()) await id('call-task').click();
          await id('call-stop-task').waitFor();
          await page.evaluate(() => { window.callTest.nextText = '只看最近三次。'; window.talk(); });
          await id('call-send').getByText('追加').waitFor();
          await checkFold(844, 390, '只看最近三次。', 1);
          await id('call-retake').click();
          await page.evaluate(() => { window.callTest.nextText = '只看最近五次。'; window.talk(); });
          await id('call-send').waitFor();
          assert.doesNotMatch(await transcript.innerText(), /三次/);
          await checkFold(375, 812, '只看最近五次。', 1);
          await id('call-send').click();
          await id('call-caption').filter({ hasText: '已追加' }).waitFor();
        } else await id('call-caption').filter({ hasText: '正在核对是否送达' }).waitFor();
        await id('call-hangup').click();
        await page.waitForFunction(() => window.originalTrack.readyState === 'ended');
        await id('call-outcome').getByText(fold ? '已挂断，任务仍在进行' : '送达待核实', { exact: true }).waitFor();
        await capture('hangup');
      } else if (legacy) {
        await page.evaluate(() => window.talk());
        await id('call-edit').waitFor();
        assert.equal(await id('call-send').count(), 0);
        await capture('held');
        await id('call-edit').click();
        await page.waitForFunction(() => window.micTrack.readyState === 'ended');
      } else {
        if (phone) {
          await controls('options', 'mic', 'speaker', 'hangup');
          assert.equal(await id('call-cut').count(), 0, 'No disabled interruption button while listening');
          await id('call-options').click();
        }
        const audioOptions = id('call-audio-options');
        if (await audioOptions.isVisible()) {
          assert.equal(await id('call-bar-voice-entry').count(), 0);
          await controls('audio-options', 'hangup');
          await audioOptions.click();
          await controls('bar-voice-entry', 'manual', 'hold-mode');
        }
        assert.equal(await id('call-manual').getAttribute('aria-checked'), 'true');
        if (await audioOptions.isVisible()) await audioOptions.click();
        await id('call-mic').click();
        await panel.getByText(tr('麦克风已静音', 'Mic muted')).waitFor();
        await id('call-mic').click();
        await page.evaluate(() => window.talk());
        await id('call-send').waitFor();
        const caption = id('call-caption');
        const voiceHint = /确认发送|confirm send/i;
        await caption.filter({ hasText: voiceHint }).waitFor();
        await controls('hangup', 'mic', 'speaker', ...(phone ? [] : ['cut']), 'discard', 'edit', 'retake', 'send');
        assert.equal(await id('call-send').getAttribute('aria-label'), tr('发送指令', 'Send task'));
        assert.equal(await id('call-edit').getAttribute('title'), tr('结束通话并转草稿', 'End call and move to draft'));
        assert.deepEqual(await page.evaluate(() => window.callTest.spoken), []);
        await id('call-mic').click();
        await caption.filter({ hasText: tr('已静音，点“发送指令”', 'Mic muted. Tap Send task') }).waitFor();
        assert.doesNotMatch(await caption.innerText(), voiceHint);
        assert.ok(await id('call-details').evaluate(e => e.clientHeight >= 40 && e.scrollHeight <= e.clientHeight + 1),
          name + ': the pending instruction must be readable even above a multiline draft');
        await capture('review');
        assert.equal(await page.evaluate(() => window.callTest.send.length), 0);
        await id('call-send').click();
        await id('call-task').getByText(tr('正在使用工具', 'Using tools')).waitFor();
        await caption.filter({ hasText: tr('点“查进度”', 'Tap Progress') }).waitFor();
        await id('call-mic').click();
        await capture('active');
        if (name === 'windows') {
          assert.ok((await panel.boundingBox()).height <= 190, 'Leave room for chat under an active call');
          assert.equal(await panel.getByText('检查最新一次 Mac 构建的日志。', { exact: true }).count(), 1);
          await controls('bar-queue-capsule', 'status', 'stop-task');
          await id('call-bar-queue-capsule').click();
          await id('agent-call-fullscreen').waitFor();
          await id('call-minimize-to-bar').click();
          await panel.waitFor();
          assert.deepEqual(await page.evaluate(() => [window.micTrack.readyState, window.callTest.mic, window.callTest.send.length]),
            ['live', 1, 1]);
        }
        await id('call-toggle').click();
        assert.equal(await id('call-caption').count(), 0);
        await capture('collapsed');
        await controls(phone ? 'options' : 'cut', 'speaker', 'mic', 'hangup');
        const tool = await id(phone ? 'call-options' : 'call-cut').boundingBox();
        assert.deepEqual([tool.width, tool.height], [44, 44]);
        const speaker = await id('call-speaker').getAttribute('aria-label');
        if (phone) assert.equal(await id('call-cut').count(), 0);
        else assert.equal(await id('call-cut').isDisabled(), true);
        await panel.getByText(tr('正在聆听', 'Listening')).waitFor();
        assert.equal(await id('call-speaker').getAttribute('aria-label'), speaker);
        if (phone) assert.equal(await id('call-cut').count(), 0);
        else assert.equal(await id('call-cut').isDisabled(), true);
        assert.equal(await id('call-toggle').getAttribute('aria-label'), tr('展开字幕', 'Expand captions'));
        await id('call-toggle').click();
        await id('call-caption').waitFor();
        assert.equal(await page.evaluate(() => window.micTrack.readyState), 'live');
        await page.evaluate(() => window.talk());
        await id('call-send').getByText(tr('追加', 'Add')).waitFor();
        await controls('hangup', ...(phone ? [] : ['cut']), 'mic', 'speaker', 'discard', 'edit', 'retake', 'send');
        assert.ok(await id('call-details').evaluate(e => e.scrollHeight <= e.clientHeight + 1),
          name + ': short follow-up should be readable without scrolling');
        await capture('follow-up');
        await id('call-mic').click();
        await caption.filter({ hasText: tr('已静音，点“追加”', 'Mic muted. Tap Add') }).waitFor();
        assert.doesNotMatch(await caption.innerText(), voiceHint);
        await controls('hangup', 'send');
        await id('call-send').click();
        await caption.filter({ hasText: tr('已追加到当前任务。', 'Added to the current task.') }).waitFor();
        if (phone) await id('call-task').click();
        await id('call-stop-task').click();
        await id('call-stop-confirm').waitFor();
        await controls('hangup', 'keep', 'stop-confirm');
        assert.equal(await id('call-stop-confirm').getAttribute('aria-label'), tr('停止任务', 'Stop task'));
        const danger = await id('call-hangup').evaluate(e => getComputedStyle(e).backgroundColor);
        const outline = await id('call-stop-confirm').evaluate(e => {
          const s = getComputedStyle(e);
          return [s.borderTopWidth, s.borderTopColor, s.backgroundColor];
        });
        assert.deepEqual(outline, ['1px', danger, 'rgba(0, 0, 0, 0)']);
        assert.equal(await id('call-task-subject').innerText(), '检查最新一次 Mac 构建的日志。');
        const subject = await id('call-task-subject').boundingBox();
        const button = await id('call-stop-confirm').boundingBox();
        assert.ok(subject.y + subject.height < button.y || subject.x + subject.width < button.x);
        assert.ok(button.x + button.width <= width && button.y + button.height <= height);
        await capture('confirm-stop');
        await id('call-keep').click();
        await page.evaluate(newer => { window.callTest.newer = newer; window.callTest.done = true; }, name === 'windows' ? 35 : 0);
        // The regular poll may finish before the next browser action.
        await id('call-status').click({ timeout: 1200 }).catch(async e => {
          if (await id('call-status').isVisible()) throw e;
        });
        await page.waitForFunction(() => window.callTest.spoken.includes('构建失败，签名证书过期。'));
        await capture('reply');
        if (reduced) assert.equal(await id('call-playback').evaluate(e => getComputedStyle(e).opacity), '1');
        await id('call-toggle').click();
        await controls('cut', 'mic', 'speaker', 'hangup');
        await id('call-cut').click();
        assert.equal(await id('call-speaker').getAttribute('aria-label'), speaker);
        await id('call-hangup').click();
        await page.waitForFunction(() => window.micTrack.readyState === 'ended');
        await id('call-outcome').getByText(tr('已挂断，回复已收到', 'Call ended. Reply received.')).waitFor();
        await page.waitForFunction(() => {
          const row = document.querySelector('[data-testid="chat-item-example-voice"]');
          if (!row || getComputedStyle(row).backgroundColor === 'rgba(0, 0, 0, 0)') return false;
          const reply = [...row.querySelectorAll('div,span')].findLast(el => el.textContent.includes('签名证书过期'));
          if (!reply) return false;
          const b = reply.getBoundingClientRect();
          return reply.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        });
        await capture('located');
      }
    }
    await panel.waitFor({ state: 'detached' });
    if (!setup) assert.equal(await input.inputValue(), legacy ? draft + '\n检查最新一次 Mac 构建的日志。' : draft);
    const stats = await page.evaluate(() => window.callTest);
    assert.equal(stats.mic, setup ? 0 : denied ? 2 : 1);
    assert.equal(stats.send.length, setup || denied || legacy ? 0 : auto === 'queue' ? 2 : 1);
    if (legacy) assert.equal(stats.controls.length, 0);
    if (lost) assert.equal(stats.controls.length, 0);
    if (!setup && !denied && !legacy && !lost && !auto) {
      if (!fold) assert.ok(stats.cancelled >= 1);
      assert.equal(stats.transcribed.length, fold ? 4 : 2);
      assert.ok(stats.transcribed.every(size => size > 20000));
      assert.equal(stats.controls.length, 1);
      assert.equal(stats.controls[0].task_id, 'example-voice');
      assert.equal(stats.controls[0].turn_id, 'test-turn');
      assert.equal(stats.controls[0].operation, 'steer');
      assert.equal(stats.send[0].task, fold ? '检查 Windows 构建。' : '检查最新一次 Mac 构建的日志。');
      if (fold) assert.equal(stats.controls[0].text, '只看最近五次。');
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

async function standardCases() {
  await run('auto-queue', 375, 812, { mobile: true, theme: 'dark', auto: 'queue' });
  await run('auto-steer', 1280, 840, { auto: 'steer' });
  await run('auto-undo', 700, 812, { mobile: true, auto: 'undo' });
  await run('windows', 1430, 890);
  await run('mac', 910, 610, { mac: true, theme: 'dark' });
  await run('windows-popout', 580, 620, { popout: true, setup: true });
  await run('mac-popout', 530, 560, { popout: true, mac: true, theme: 'dark', denied: true });
  await run('old-hub', 1000, 720, { legacy: true });
  await run('phone-setup', 390, 844, { mobile: true, setup: true });
  await run('phone', 390, 844, { mobile: true, plus: true });
  await run('compact', 340, 660, { mobile: true, theme: 'dark' });
  await run('compact-draft', 320, 568, { mobile: true, english: true, multiline: true });
  await run('phone-375', 375, 812, { mobile: true });
  await run('landscape', 667, 375, { mobile: true });
  await run('landscape-draft', 667, 375, { mobile: true, multiline: true, topInset: 28 });
  await run('landscape-dark', 844, 390, { mobile: true, theme: 'dark', english: true, reduced: true });
  await run('short-popout', 520, 385, { popout: true, theme: 'dark' });
  await run('fold-retake', 375, 812, { mobile: true, multiline: true, fold: true });
  await run('lost-ack', 840, 640, { lost: true });
}

try {
  if (process.argv.includes('--hold')) {
    await run('hold-window', 1100, 760);
    await run('hold-phone', 390, 844, { mobile: true });
    await run('hold-small', 320, 568, { mobile: true, theme: 'dark' });
    await run('hold-landscape', 667, 375, { mobile: true });
  } else await standardCases();
} finally {
  await browser.close();
  web.close();
}
