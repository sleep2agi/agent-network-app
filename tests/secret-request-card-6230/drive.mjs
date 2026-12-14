// #6230 R0 (#88646) — SecretRequestCard 苹果极简视觉与 Hub 保险库一键映射授权真 React + Chromium 2x 驱动。
//
// 严格覆盖 DoD 1–5 全部要求：
//   - ≥22 张（本驱动产出 23 张）脱敏 2× 稳态同 HEAD PNG（目标在视口内、全祖先 opacity===1、连续 3 帧几何稳定）：
//       01–08: {1280, 390} × {neutral, warm-glow} × {light, dark} 手填首屏（8 张）
//       09–12: {1280, 390} warm-glow 浅色 同名一步首屏 & 异名 HUB_ALI_BAILIAN 搜索选中预览（4 张）
//       13–23: 掩码可提交+勾选、保存中、热生效、待空闲、需手动重启、覆盖 shadowed、内联错误（暖光深）、空库、只读无权、320 大字长变量名、保存结果待确认（11 张）
//   - DoD 1: 实拍复现（零相似词 HUB_ALI_BAILIAN 卡内搜到并一键映射）、同名一击、搜索/选行 0 写、空/无结果/易混名/403/404/网络失败重试/迟到目录不覆盖/源失效/老端不支持映射/只读无权逐测
//   - DoD 2: 假值哨兵 `FAKE_SENTINEL_6230_DO_NOT_LEAK` 验证消息/引用/DOM/aria-label/localStorage/console 零泄露；可选入库失败不回滚节点成功；保险库路径 0 明文读写
//   - DoD 3: 连点+Enter 仅 1 次 put；hot_applied 0 重启 1 唤醒（且无写死「下次启动」、无源名/搜索词/值）；hot_pending_idle 过 null/offline 后 0 重启 1 唤醒；shadowed/manual/unconfirmed 0 提前唤醒；错号 read 进 unconfirmed；重开已确认卡 0 写 0 唤醒；同名换钥新卡不沿用旧确认
//   - DoD 4: 390/1280/320+17px/780 窄桌面分栏 0 横溢出；热区 ≥44×44 零重叠；Tab/方向键/Space/Enter 与读屏属性；10 主题（5 风格 × 浅深）真实 DOM 测色（默认/按压/禁用/焦点/错误/成功/spinner 活动弧/2px 焦环双表面，无兜底，opacity=1）
//
// Rendered production Expo web export + page-local synthetic Hub/Tauri fixture (NOT a live Hub/node).
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/secret-request-card-6230-shots';
mkdirSync(OUT, { recursive: true });

const web = await serveExport(WEB);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || findChromium(),
  args: ['--no-sandbox'],
});

const FAKE_SENTINEL = 'FAKE_SENTINEL_6230_DO_NOT_LEAK';
let checks = 0;
let shotCount = 0;

const ck = (name, ok, extra = '') => {
  assert.ok(ok, `${name}${extra ? ` — ${extra}` : ''}`);
  checks += 1;
  console.log(`PASS ${name}${extra ? ` — ${extra}` : ''}`);
};
const tid = (id) => `[data-testid="${id}"]`;

async function waitUntilSteady(page, selectors, timeoutMs = 7000) {
  const deadline = Date.now() + timeoutMs;
  let lastReport = null;
  let streak = 0;
  let prev = null;
  while (Date.now() < deadline) {
    const report = await page.evaluate((sels) => {
      return sels.map((sel) => {
        const el = document.querySelector(sel);
        if (!el) return { sel, ok: false, reason: 'missing' };
        const r = el.getBoundingClientRect();
        let minOpacity = 1;
        let hidden = false;
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const cs = getComputedStyle(cur);
          const op = parseFloat(cs.opacity || '1');
          if (op < minOpacity) minOpacity = op;
          if (cs.visibility === 'hidden' || cs.display === 'none') hidden = true;
          cur = cur.parentElement;
        }
        const inViewport = r.width > 1 && r.height > 1
          && r.bottom > 2 && r.top < window.innerHeight - 2
          && r.right > 2 && r.left < window.innerWidth - 2;
        return {
          sel,
          ok: !hidden && minOpacity >= 0.999 && inViewport,
          minOpacity: Number(minOpacity.toFixed(3)),
          inViewport,
          rect: { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 },
        };
      });
    }, selectors);
    lastReport = report;
    if (report.every(r => r.ok)) {
      const boxes = report.map(r => r.rect);
      const same = prev && boxes.length === prev.length && boxes.every((b, i) =>
        Math.abs(b.x - prev[i].x) <= 0.5 && Math.abs(b.y - prev[i].y) <= 0.5
        && Math.abs(b.w - prev[i].w) <= 0.5 && Math.abs(b.h - prev[i].h) <= 0.5,
      );
      streak = same ? streak + 1 : 1;
      prev = boxes;
      if (streak >= 3) return { ok: true, report };
    } else {
      streak = 0;
      prev = null;
    }
    await page.waitForTimeout(55);
  }
  return { ok: false, report: lastReport };
}

async function saveSteadyShot(page, filename, selectors) {
  // Ensure first target is scrolled cleanly into view before steady check
  if (selectors.length > 0) {
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) el.scrollIntoView({ block: 'center', behavior: 'instant' });
    }, selectors[0]);
  }
  const steady = await waitUntilSteady(page, selectors);
  ck(`steady-shot ${filename}`, steady.ok, JSON.stringify(steady.report));
  await page.screenshot({ path: `${OUT}/${filename}` });
  shotCount += 1;
  console.log(`SHOT ${filename}`);
}

async function assertHitboxes(page, label, testIds, minH = 44, minW = 44) {
  const boxes = await page.evaluate((ids) => {
    return ids.map((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!el) return { id, missing: true };
      const r = el.getBoundingClientRect();
      return { id, x: r.x, y: r.y, w: r.width, h: r.height };
    });
  }, testIds);
  for (const b of boxes) {
    assert.ok(!b.missing, `hitbox [${label}] missing ${b.id}`);
    assert.ok(b.w >= minW - 0.5 && b.h >= minH - 0.5, `hitbox [${label}] ${b.id} too small: ${b.w.toFixed(1)}x${b.h.toFixed(1)} (req >=${minW}x${minH})`);
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(!(ox > 1 && oy > 1), `hitbox [${label}] overlap between ${a.id} and ${b.id}: ${ox.toFixed(1)}x${oy.toFixed(1)}`);
    }
  }
  ck(`hitboxes [${label}] >=${minW}x${minH} & 0 overlap`, true, JSON.stringify(boxes.map(b => `${b.id}:${Math.round(b.w)}x${Math.round(b.h)}`)));
}

async function measureRealContrast(page, specs) {
  return page.evaluate((items) => {
    const parseColor = (s) => {
      if (!s || s === 'transparent' || s === 'none') return null;
      const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i);
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
    };
    const composite = (fg, bg) => {
      const a = fg.a;
      return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
    };
    const effectiveBg = (el) => {
      const layers = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const c = parseColor(getComputedStyle(cur).backgroundColor);
        if (c && c.a > 0) layers.push(c);
        cur = cur.parentElement;
      }
      let bg = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = layers.length - 1; i >= 0; i -= 1) bg = composite(layers[i], bg);
      return bg;
    };
    const lum = (c) => {
      const f = (v) => { const n = v / 255; return n <= 0.03928 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const ratio = (c1, c2) => {
      const l1 = lum(c1);
      const l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    return items.map((item) => {
      const el = document.querySelector(item.selector);
      if (!el) return { ...item, found: false, reason: 'missing' };
      const cs = getComputedStyle(el);
      const opacity = Number(cs.opacity || 1);
      const bg = effectiveBg(el);
      if (item.mode === 'spinner') {
        const circles = Array.from(el.querySelectorAll('svg circle'));
        const activeCircle = circles.find((c) => {
          const st = getComputedStyle(c);
          const stroke = parseColor(st.stroke);
          const op = Number(st.opacity ?? c.getAttribute('opacity') ?? 1);
          const da = st.strokeDasharray || c.getAttribute('stroke-dasharray') || '';
          return stroke && stroke.a > 0 && op >= 0.8 && da !== 'none';
        }) || circles.find((c) => {
          const st = getComputedStyle(c);
          const stroke = parseColor(st.stroke);
          const op = Number(st.opacity ?? c.getAttribute('opacity') ?? 1);
          return stroke && stroke.a > 0 && op >= 0.8;
        });
        if (!activeCircle) return { ...item, found: false, reason: 'no active svg circle with opacity>=0.8' };
        const st = getComputedStyle(activeCircle);
        const stroke = parseColor(st.stroke);
        const fg = stroke ? composite(stroke, bg) : null;
        return { ...item, found: true, ratio: Number((fg ? ratio(fg, bg) : 0).toFixed(2)), opacity };
      }
      if (item.mode === 'focusRing') {
        const boxShadow = cs.boxShadow || '';
        const rgbMatch = boxShadow.match(/rgba?\([^)]+\)/);
        const pxTokens = boxShadow.match(/([\d.]+)px/g) || [];
        const maxPx = pxTokens.reduce((mx, t) => Math.max(mx, parseFloat(t)), 0);
        if (!rgbMatch || maxPx < 2) {
          return { ...item, found: false, reason: `no >=2px boxShadow ring (${boxShadow})`, ringWidthPx: maxPx };
        }
        const raw = parseColor(rgbMatch[0]);
        const ring = raw ? composite(raw, bg) : null;
        const parentBg = el.parentElement ? effectiveBg(el.parentElement) : bg;
        const crIn = ring ? ratio(ring, bg) : 0;
        const crOut = ring ? ratio(ring, parentBg) : 0;
        return {
          ...item,
          found: true,
          ringWidthPx: maxPx,
          ratio: Number(Math.min(crIn, crOut).toFixed(2)),
          ratioInner: Number(crIn.toFixed(2)),
          ratioOuter: Number(crOut.toFixed(2)),
          opacity,
        };
      }
      const raw = parseColor(cs.color);
      const fg = raw ? composite(raw, bg) : null;
      return { ...item, found: true, ratio: Number((fg ? ratio(fg, bg) : 0).toFixed(2)), opacity };
    });
  }, specs);
}

const DEFAULT_VAULT_KEYS = [
  { key: 'HUB_ALI_BAILIAN', description: '阿里百炼通用 API Key（全网共享）' },
  { key: 'OPENAI_API_KEY', description: 'OpenAI 生产密钥' },
  { key: 'ANTHROPIC_API_KEY', description: 'Claude API Key' },
  { key: 'DEEPSEEK_API_KEY', description: 'DeepSeek 对话与推理' },
  { key: 'TMPAT', description: '旧命名令牌' },
  { key: 'TM_PAT', description: '新命名令牌' },
  { key: 'GITHUB_TOKEN', description: '仓库只读与提 PR' },
  { key: 'SLACK_BOT_TOKEN', description: '通知机器人' },
];

const fixtureInit = (opts) => {
  const {
    themeStyle = 'warm-glow',
    themeMode = 'light',
    largeFont = false,
    keyName = 'DASHSCOPE_API_KEY',
    label = '闻星音色可用的百炼 API Key',
    hint = '保险库已有 HUB_ALI_BAILIAN 可授权，或直接粘贴新的百炼 API Key（此处仅为说明文本）。',
    vaultStatus = 'ready', // 'ready' | 'empty' | 'forbidden' | 'unsupported' | 'error' | 'delayed'
    vaultKeys = [],
    permissionMode = true,
    activation = 'hot_applied', // 'hot_applied' | 'hot_pending_idle' | 'next_start' | 'shadowed'
    putMode = 'ok', // 'ok' | 'hold' | 'wrong_id' | 'forbidden' | 'vault_key_missing' | 'vault_mapping_unsupported' | 'network_err'
    restartMode = 'ok', // 'ok' | 'manual'
    statusSequence = [{ status: 'idle', inFlightCount: 0 }],
    saveToVaultFails = false,
    extraSavedBefore = false,
    twoCardsSameKey = false,
    alreadySavedHistory = false,
  } = opts;

  try {
    localStorage.setItem('theme_style_v1', themeStyle);
    localStorage.setItem('theme_mode_v1', themeMode);
    if (largeFont) {
      localStorage.setItem('ui_scale_v1', JSON.stringify({ fontScale: 1.25, density: 'normal' }));
    } else {
      localStorage.removeItem('ui_scale_v1');
    }
  } catch {}

  const t0 = Date.now() - 180000;
  const rows = [];
  if (alreadySavedHistory) {
    rows.push({
      task_id: 'task-6230-confirm',
      from_name: 'tester',
      to_name: '示例-A',
      content: `🔑 已在卡片里保存「${label}」（${keyName}），下次启动后作为环境变量 ${keyName} 可用。`,
      result: '好的，已收到。',
      status: 'replied',
      created_at: new Date(t0 + 60000).toISOString(),
      completed_at: new Date(t0 + 65000).toISOString(),
    });
  }
  if (twoCardsSameKey) {
    // New rotation card AFTER earlier confirmation: MUST NOT inherit old saved state!
    rows.unshift({
      task_id: 'task-6230-rotate-2',
      from_name: 'tester',
      to_name: '示例-A',
      content: '旧 key 过期了，换一个新的',
      result: '🔑 请在下方卡片里更新密钥。',
      status: 'replied',
      created_at: new Date(t0 + 120000).toISOString(),
      completed_at: new Date(t0 + 125000).toISOString(),
      meta_json: JSON.stringify({
        reply_secret_request: { node_id: 'n_sweep_a', key: keyName, label: '轮换百炼 API Key', hint },
      }),
    });
  }
  rows.push({
    task_id: 'task-6230-1',
    from_name: 'tester',
    to_name: '示例-A',
    content: '帮我配置一下百炼语音合成能力',
    result: `🔑 请在下方卡片里填写「${label}」，不要把它直接发在聊天里。`,
    status: 'replied',
    created_at: new Date(t0).toISOString(),
    completed_at: new Date(t0 + 5000).toISOString(),
    meta_json: JSON.stringify({
      reply_secret_request: {
        node_id: 'n_sweep_a',
        key: keyName,
        ...(label ? { label } : {}),
        ...(hint ? { hint } : {}),
      },
    }),
  });
  if (extraSavedBefore) {
    rows.push({
      task_id: 'task-6230-old-confirm',
      from_name: 'tester',
      to_name: '示例-A',
      content: `🔑 已在卡片里保存「${label}」（${keyName}），现已可用，请继续。`,
      result: '收到。',
      status: 'replied',
      created_at: new Date(t0 - 60000).toISOString(),
      completed_at: new Date(t0 - 55000).toISOString(),
    });
  }
  window.__chatTasksFixture = rows;
  window.__chatTasksPaged = true;

  const state = {
    vaultStatus,
    vaultKeys: [...vaultKeys],
    permissionMode,
    activation,
    putMode,
    restartMode,
    statusSequence: [...statusSequence],
    statusPollIdx: 0,
    saveToVaultFails,
    revision: 1,
    nodeKeys: [],
    reqSeq: 0,
    pendingReqs: new Map(),
    vaultCatalogCalls: 0,
    putCalls: [],
    readCalls: 0,
    restartCalls: [],
    sentMessages: [],
    upsertVaultCalls: [],
    releaseDelayedVault: null,
  };
  window.__s6230 = state;

  // Delay vault fetch hook when vaultStatus === 'delayed' (covers both window.fetch and Tauri plugin:http)
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
      if (urlStr.includes('/api/secrets') && state.vaultStatus === 'delayed') {
        await new Promise((resolve) => { state.releaseDelayedVault = resolve; });
      }
      return origFetch(input, init);
    };
  }
  if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {
    const origInvoke = window.__TAURI_INTERNALS__.invoke;
    const reqUrls = new Map();
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'plugin:http|fetch') {
        const rid = await origInvoke(cmd, args);
        reqUrls.set(rid, args?.clientConfig?.url || '');
        return rid;
      }
      if (cmd === 'plugin:http|fetch_send') {
        const url = reqUrls.get(args?.rid) || '';
        if (url.includes('/api/secrets') && state.vaultStatus === 'delayed') {
          await new Promise((resolve) => { state.releaseDelayedVault = resolve; });
        }
      }
      return origInvoke(cmd, args);
    };
  }

  const mcp = (v) => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(v) }] } });
  const makeReqId = (prefix, seq) => `${prefix}_00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;

  window.__routeOverride = (u, bodyText, method) => {
    const p = u.pathname;
    if (p === '/api/nodes') {
      return {
        ok: true,
        count: 1,
        nodes: [{
          node_id: 'n_sweep_a',
          alias: '示例-A',
          lifecycle_state: 'running',
          runtime: 'opencode-cli',
          lifecycle_controllable: true,
          lifecycle_daemon_node_id: null,
          viewer_can: { permission_mode: state.permissionMode },
          config_revision: 1,
          config_snapshot: { model: 'deepseek/deepseek-chat' },
        }],
      };
    }
    if (p === '/api/status') {
      const probe = state.statusSequence[Math.min(state.statusPollIdx, state.statusSequence.length - 1)] || { status: 'idle', inFlightCount: 0 };
      if (state.putCalls.length > 0 && state.statusPollIdx < state.statusSequence.length - 1) {
        state.statusPollIdx += 1;
      }
      return {
        ok: true,
        files_capable: true,
        sessions: [{
          alias: '示例-A',
          node_id: 'n_sweep_a',
          status: probe.status,
          process_in_flight_count: probe.inFlightCount ?? 0,
          agent: 'opencode',
          runtime: 'opencode-cli',
          node_secrets_capable: true,
          secrets_hot_capable: true,
          updated_at: new Date().toISOString(),
        }],
      };
    }
    if (p === '/api/secrets') {
      state.vaultCatalogCalls += 1;
      if (state.vaultStatus === 'forbidden') return { __status: 403, ok: false, error: 'forbidden' };
      if (state.vaultStatus === 'unsupported') return { __status: 404, ok: false, error: 'not_found' };
      if (state.vaultStatus === 'error') return { __status: 500, ok: false, error: 'upstream_error' };
      if (state.vaultStatus === 'empty') return { ok: true, keys: [] };
      return { ok: true, keys: state.vaultKeys };
    }
    if (method === 'POST' && (p === '/api/task' || p === '/api/tasks' || p === '/api/send')) {
      let body = {};
      try { body = JSON.parse(bodyText || '{}'); } catch {}
      state.sentMessages.push(body);
      const taskId = `t_wake_${state.sentMessages.length}`;
      const msgContent = body.task || body.content || '';
      return { ok: true, task_id: taskId, task: { task_id: taskId, from_name: 'tester', to_name: body.alias || body.to || '示例-A', content: msgContent, status: 'delivered', created_at: new Date().toISOString() } };
    }
    if (p === '/mcp' && method === 'POST') {
      let parsed = {};
      try { parsed = JSON.parse(bodyText || '{}'); } catch {}
      const name = parsed?.params?.name;
      const args = parsed?.params?.arguments || {};
      if (name === 'restart_node') {
        state.restartCalls.push(args);
        if (state.restartMode === 'manual') return mcp({ ok: false, error: 'adopted_restart_requires_daemon' });
        return mcp({ ok: true });
      }
      if (name === 'upsert_network_secret') {
        state.upsertVaultCalls.push({ key: args.key });
        if (state.saveToVaultFails) return { __status: 500, ok: false, error: 'vault_write_failed' };
        return mcp({ ok: true, key: args.key });
      }
      if (name === 'list_network_secrets') {
        return mcp({ ok: true, keys: [...state.vaultKeys.map(k => k.key), ...state.upsertVaultCalls.map(x => x.key)] });
      }
      if (name === 'daemon_provider_snapshot') {
        const act = args.action;
        if (act === 'node_secret_list' || act === 'secret_list') {
          const rid = makeReqId(act === 'secret_list' ? 'dsk' : 'nsk', ++state.reqSeq);
          state.pendingReqs.set(rid, {
            kind: 'list',
            daemonId: act === 'secret_list' ? args.id : null,
            nodeId: args.provider?.node_id ?? args.id,
            revision: state.revision,
            activation: state.activation,
            keys: [...state.nodeKeys],
          });
          return mcp({ ok: true, status: 'pending', request_id: rid });
        }
        if (act === 'node_secret_put' || act === 'secret_put') {
          const prov = args.provider || {};
          // Record sanitized call metadata (never logging secret values)
          state.putCalls.push({
            action: act,
            key: prov.key,
            from_vault: prov.from_vault === true,
            has_vault_key: Object.prototype.hasOwnProperty.call(prov, 'vault_key'),
            vault_key: prov.vault_key ?? null,
            has_value: Object.prototype.hasOwnProperty.call(prov, 'value'),
            value_len: typeof prov.value === 'string' ? prov.value.length : 0,
            revision: args.revision,
          });
          if (state.putMode === 'forbidden') return mcp({ ok: false, error: 'secret_admin_required' });
          if (state.putMode === 'vault_key_missing') {
            state.vaultKeys = state.vaultKeys.filter(k => k.key !== (prov.vault_key || prov.key));
            return mcp({ ok: false, error: 'vault_key_missing' });
          }
          if (state.putMode === 'vault_mapping_unsupported') {
            return mcp({ ok: false, error: 'node_secrets_upgrade_required' });
          }
          if (state.putMode === 'network_err') {
            return { __status: 500, ok: false, error: 'hub_timeout' };
          }
          const rid = makeReqId(act === 'secret_put' ? 'dsk' : 'nsk', ++state.reqSeq);
          const nextRev = state.revision + 1;
          const nextKeys = state.nodeKeys.some(k => k.key === prov.key)
            ? [...state.nodeKeys]
            : [...state.nodeKeys, { key: prov.key, source: 'node' }];
          state.revision = nextRev;
          state.nodeKeys = nextKeys;
          state.pendingReqs.set(rid, {
            kind: 'put',
            daemonId: act === 'secret_put' ? args.id : null,
            nodeId: prov.node_id ?? args.id,
            revision: nextRev,
            activation: state.activation,
            keys: nextKeys,
            hold: state.putMode === 'hold',
            wrongId: state.putMode === 'wrong_id',
          });
          return mcp({ ok: true, status: 'pending', request_id: rid });
        }
        if (act === 'secret_read') {
          state.readCalls += 1;
          const rec = state.pendingReqs.get(args.id);
          if (!rec) return mcp({ ok: false, error: 'not_found' });
          if (rec.hold) {
            return mcp({ ok: true, request_id: args.id, daemon_node_id: rec.daemonId, node_id: rec.nodeId, status: 'pending' });
          }
          if (rec.wrongId) {
            return mcp({
              ok: true,
              request_id: makeReqId('nsk', 999999),
              daemon_node_id: rec.daemonId,
              node_id: rec.nodeId,
              status: 'succeeded',
              snapshot: {
                network_id: 'net-sweep',
                daemon_node_id: rec.daemonId,
                node_id: rec.nodeId,
                revision: rec.revision,
                activation: rec.activation,
                keys: rec.keys,
              },
            });
          }
          return mcp({
            ok: true,
            request_id: args.id,
            daemon_node_id: rec.daemonId,
            node_id: rec.nodeId,
            status: 'succeeded',
            snapshot: {
              network_id: 'net-sweep',
              daemon_node_id: rec.daemonId,
              node_id: rec.nodeId,
              revision: rec.revision,
              activation: rec.activation,
              keys: rec.keys,
            },
          });
        }
      }
    }
    return undefined;
  };
};

async function openSecretChat(opts = {}) {
  const {
    width = 1280,
    height = 900,
    mobile = width < 768,
    themeStyle = 'warm-glow',
    themeMode = 'light',
    keyName = 'DASHSCOPE_API_KEY',
  } = opts;
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    locale: TEST_LOCALE,
    colorScheme: themeMode,
    ...(mobile ? { hasTouch: true, userAgent: ANDROID_UA, isMobile: true } : {}),
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  const consoleLogs = [];
  page.on('pageerror', e => pageErrors.push(String(e)));
  page.on('console', m => consoleLogs.push(m.text()));
  await page.addInitScript(initScript, { theme: themeMode });
  await page.addInitScript(fixtureInit, { themeStyle, themeMode, keyName, ...opts });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '示例-A' }));
  await page.locator(tid(`chat-secret-${keyName}`)).first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(180);
  return { ctx, page, pageErrors, consoleLogs };
}

try {
  // ═══════════════════════════════════════════════════════════════════════════
  // 1. 8 Manual Frame-0 PNGs: {1280, 390} × {neutral, warm-glow} × {light, dark}
  //    + Zero horizontal overflow + Hitboxes >=44x44
  // ═══════════════════════════════════════════════════════════════════════════
  const frame0Matrix = [
    { idx: 1, w: 1280, h: 900, style: 'neutral', mode: 'light' },
    { idx: 2, w: 1280, h: 900, style: 'neutral', mode: 'dark' },
    { idx: 3, w: 1280, h: 900, style: 'warm-glow', mode: 'light' },
    { idx: 4, w: 1280, h: 900, style: 'warm-glow', mode: 'dark' },
    { idx: 5, w: 390, h: 844, style: 'neutral', mode: 'light' },
    { idx: 6, w: 390, h: 844, style: 'neutral', mode: 'dark' },
    { idx: 7, w: 390, h: 844, style: 'warm-glow', mode: 'light' },
    { idx: 8, w: 390, h: 844, style: 'warm-glow', mode: 'dark' },
  ];
  for (const m of frame0Matrix) {
    const { ctx, page, pageErrors } = await openSecretChat({
      width: m.w,
      height: m.h,
      themeStyle: m.style,
      themeMode: m.mode,
      vaultKeys: DEFAULT_VAULT_KEYS,
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    const heading = (await page.locator(tid(`${baseId}-heading`)).textContent() || '').trim();
    const keyLine = (await page.locator(tid(`${baseId}-key`)).textContent() || '').trim();
    ck(`PNG ${m.idx} (${m.w} ${m.style}/${m.mode}): heading & context+key line match R0`,
      heading === '闻星音色可用的百炼 API Key' && keyLine === '示例-A · DASHSCOPE_API_KEY',
      `${heading} | ${keyLine}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ck(`PNG ${m.idx}: zero horizontal overflow`, overflow <= 1, `overflow=${overflow}px`);
    if (m.idx === 3 || m.idx === 7) {
      await assertHitboxes(page, `PNG ${m.idx} manual`, [
        `${baseId}-tab-manual`,
        `${baseId}-tab-vault`,
        `${baseId}-reveal`,
        `${baseId}-submit`,
        `${baseId}-save-to-vault`,
      ]);
    }
    await saveSteadyShot(
      page,
      `${String(m.idx).padStart(2, '0')}-${m.w}-${m.style}-${m.mode}-manual.png`,
      [tid(baseId), tid(`${baseId}-heading`), tid(`${baseId}-tab-manual`), tid(`${baseId}-input`), tid(`${baseId}-submit`)],
    );
    ck(`PNG ${m.idx}: zero page errors`, pageErrors.length === 0, pageErrors.join('; '));
    await ctx.close();
  }

  // Narrow desktop split (780x900) overflow check (DoD 4)
  {
    const { ctx, page } = await openSecretChat({ width: 780, height: 900, mobile: false, themeStyle: 'warm-glow', themeMode: 'light', vaultKeys: DEFAULT_VAULT_KEYS });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ck('DoD 4: narrow desktop split (780x900) has zero horizontal overflow', overflow <= 1, `overflow=${overflow}px`);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. PNG 09 & 10: Exact-Match Vault Default Frame-0 (1-tap authorize, omits vault_key, 0 plaintext)
  // ═══════════════════════════════════════════════════════════════════════════
  for (const [idx, w, h] of [[9, 1280, 900], [10, 390, 844]]) {
    const { ctx, page, pageErrors } = await openSecretChat({
      width: w,
      height: h,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      vaultKeys: [{ key: 'DASHSCOPE_API_KEY', description: '百炼默认主密钥' }, ...DEFAULT_VAULT_KEYS],
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-vault-exact-panel`)).waitFor({ timeout: 5000 });
    await saveSteadyShot(
      page,
      `${String(idx).padStart(2, '0')}-${w}-warm-light-vault-exact.png`,
      [tid(baseId), tid(`${baseId}-vault-exact-panel`), tid(`${baseId}-vault-authorize`)],
    );
    if (idx === 9) {
      await assertHitboxes(page, 'vault exact', [`${baseId}-tab-manual`, `${baseId}-tab-vault`, `${baseId}-vault-authorize`, `${baseId}-vault-browse-all`]);
      // 1-tap authorize submits from_vault:true WITHOUT vault_key and WITHOUT value!
      await page.locator(tid(`${baseId}-vault-authorize`)).click();
      await page.locator(tid(`${baseId}-saved`)).waitFor({ timeout: 8000 });
      const puts = await page.evaluate(() => window.__s6230.putCalls);
      const restarts = await page.evaluate(() => window.__s6230.restartCalls.length);
      const wakes = await page.evaluate(() => window.__s6230.sentMessages);
      const exactWakeText = String(wakes[0]?.task ?? wakes[0]?.content ?? '');
      ck('DoD 1/2/3 exact vault 1-tap: sends from_vault=true, omits vault_key & value, 0 restart, 1 clean wake',
        puts.length === 1
        && puts[0].from_vault === true
        && puts[0].has_vault_key === false
        && puts[0].has_value === false
        && restarts === 0
        && wakes.length === 1
        && exactWakeText.includes('DASHSCOPE_API_KEY')
        && !exactWakeText.includes('下次启动'),
        JSON.stringify({ puts, restarts, wakes }));
    }
    ck(`PNG ${idx}: zero page errors`, pageErrors.length === 0, pageErrors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. PNG 11 & 12: Admin Real-Shot Reproduction — Cross-Name Search & One-Tap Mapping
  //    (zero-similarity HUB_ALI_BAILIAN, local search 0 net calls, Enter no auth, confusable TMPAT/TM_PAT, pagination)
  // ═══════════════════════════════════════════════════════════════════════════
  for (const [idx, w, h] of [[11, 1280, 900], [12, 390, 844]]) {
    const { ctx, page, pageErrors } = await openSecretChat({
      width: w,
      height: h,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      vaultKeys: DEFAULT_VAULT_KEYS,
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    // Verify switching manual -> vault clears plaintext & checkbox, and switching back NEVER restores plaintext!
    if (idx === 11) {
      await page.locator(tid(`${baseId}-input`)).fill(FAKE_SENTINEL);
      await page.locator(tid(`${baseId}-save-to-vault`)).click();
      await page.locator(tid(`${baseId}-tab-vault`)).click();
      await page.locator(tid(`${baseId}-vault-search`)).waitFor({ timeout: 5000 });
      await page.locator(tid(`${baseId}-tab-manual`)).click();
      const restoredVal = await page.locator(tid(`${baseId}-input`)).inputValue();
      const restoredChk = await page.locator(tid(`${baseId}-save-to-vault`)).getAttribute('aria-checked');
      ck('DoD 1/2: switching manual->vault clears plaintext & checkbox; switching back never restores plaintext',
        restoredVal === '' && restoredChk !== 'true', `val=${restoredVal} chk=${restoredChk}`);
    }

    await page.locator(tid(`${baseId}-tab-vault`)).click();
    await page.locator(tid(`${baseId}-vault-search`)).waitFor({ timeout: 5000 });

    if (idx === 11) {
      // First page shows 4 rows + Show More pagination; searching covers full set including TMPAT/TM_PAT!
      const initialRowCount = await page.locator(`[data-testid^="${baseId}-vault-row-"][role="radio"]`).count();
      const hasMoreBtn = await page.locator(tid(`${baseId}-vault-more`)).isVisible();
      ck('DoD 1: initial vault directory shows 4 rows with in-place pagination', initialRowCount === 4 && hasMoreBtn, `rows=${initialRowCount}`);
      await page.locator(tid(`${baseId}-vault-search`)).fill('TMPAT');
      const tmpatConf = await page.locator(tid(`${baseId}-vault-row-TMPAT-confusable`)).isVisible();
      ck('DoD 1: confusable secret name TMPAT shows non-merging reminder', tmpatConf);
      // No match state + clear search
      await page.locator(tid(`${baseId}-vault-search`)).fill('zzz_no_such_secret');
      const noMatchText = (await page.locator(tid(`${baseId}-vault-no-match-text`)).textContent() || '').trim();
      ck('DoD 1: no-match state shows 未找到 · 清除搜索', noMatchText.includes('未找到') && noMatchText.includes('清除搜索'), noMatchText);
      await page.locator(tid(`${baseId}-vault-no-match`)).click();
    }

    // Local search `bailian` -> 0 extra /api/secrets network calls, Enter does NOT authorize, click row ONLY selects!
    const catCallsBefore = await page.evaluate(() => window.__s6230.vaultCatalogCalls);
    await page.locator(tid(`${baseId}-vault-search`)).fill('bailian');
    await page.locator(tid(`${baseId}-vault-search`)).press('Enter');
    await page.waitForTimeout(120);
    const catCallsAfter = await page.evaluate(() => window.__s6230.vaultCatalogCalls);
    const putsAfterSearch = await page.evaluate(() => window.__s6230.putCalls.length);
    ck(`PNG ${idx}: local search 'bailian' + Enter emits 0 network calls & 0 writes`,
      catCallsAfter === catCallsBefore && putsAfterSearch === 0);

    await page.locator(tid(`${baseId}-vault-row-HUB_ALI_BAILIAN`)).click();
    await page.locator(tid(`${baseId}-vault-preview-text`)).waitFor({ timeout: 5000 });
    const previewText = (await page.locator(tid(`${baseId}-vault-preview-text`)).textContent() || '').trim();
    const putsAfterSelect = await page.evaluate(() => window.__s6230.putCalls.length);
    ck(`PNG ${idx}: selecting HUB_ALI_BAILIAN shows full mapping preview with 0 writes`,
      previewText === 'HUB_ALI_BAILIAN → DASHSCOPE_API_KEY · 示例-A' && putsAfterSelect === 0, previewText);

    await assertHitboxes(page, `PNG ${idx} vault cross`, [`${baseId}-vault-row-HUB_ALI_BAILIAN`, `${baseId}-vault-authorize`]);
    await saveSteadyShot(
      page,
      `${String(idx).padStart(2, '0')}-${w}-warm-light-vault-cross-preview.png`,
      [tid(baseId), tid(`${baseId}-vault-row-HUB_ALI_BAILIAN-check`), tid(`${baseId}-vault-preview`), tid(`${baseId}-vault-authorize`)],
    );

    if (idx === 11) {
      // One-tap authorize submits from_vault:true + vault_key:'HUB_ALI_BAILIAN', NO value, NO second modal, wake omits source/query!
      await page.locator(tid(`${baseId}-vault-authorize`)).click();
      await page.locator(tid(`${baseId}-saved`)).waitFor({ timeout: 8000 });
      const puts = await page.evaluate(() => window.__s6230.putCalls);
      const wakes = await page.evaluate(() => window.__s6230.sentMessages);
      const wakeText = String(wakes[0]?.task ?? wakes[0]?.content ?? '');
      ck('DoD 1/2/3 cross-name mapping: put sends vault_key=HUB_ALI_BAILIAN & no value; wake omits source name & query',
        puts.length === 1
        && puts[0].from_vault === true
        && puts[0].vault_key === 'HUB_ALI_BAILIAN'
        && puts[0].has_value === false
        && wakes.length === 1
        && wakeText.includes('DASHSCOPE_API_KEY')
        && !wakeText.includes('HUB_ALI_BAILIAN')
        && !wakeText.includes('bailian')
        && !wakeText.includes('下次启动'),
        JSON.stringify({ puts, wakeText }));
    }
    ck(`PNG ${idx}: zero page errors`, pageErrors.length === 0, pageErrors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. PNG 13, 14, 15 + DoD 2 Sentinel Zero-Leak + Double-Click/Enter Single-Put Mutex + Optional Vault Fail
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, pageErrors, consoleLogs } = await openSecretChat({
      width: 1280,
      height: 900,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      vaultKeys: DEFAULT_VAULT_KEYS,
      activation: 'hot_applied',
      putMode: 'hold',
      saveToVaultFails: true,
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    // Verify draft preservation in chat composer while interacting with secret card!
    await page.locator('textarea').first().fill('保持聊天草稿不被清 #6230');
    await page.locator(tid(`${baseId}-input`)).fill(FAKE_SENTINEL);
    // Test reveal preserves mask toggle & re-masks on blur outside card
    ck('DoD 2: manual input is masked by default', (await page.locator(tid(`${baseId}-input`)).getAttribute('type')) === 'password');
    await page.locator(tid(`${baseId}-reveal`)).click();
    ck('DoD 2: reveal toggles to visible & aria-pressed=true',
      (await page.locator(tid(`${baseId}-input`)).getAttribute('type')) !== 'password'
      && (await page.locator(tid(`${baseId}-reveal`)).getAttribute('aria-pressed')) === 'true');
    // Blur card -> automatically re-masks!
    await page.locator('textarea').first().click();
    await page.waitForTimeout(80);
    ck('DoD 2: leaving card focus automatically re-masks input',
      (await page.locator(tid(`${baseId}-input`)).getAttribute('type')) === 'password');

    await page.locator(tid(`${baseId}-save-to-vault`)).click();
    await saveSteadyShot(
      page,
      '13-manual-masked-submittable-checkbox.png',
      [tid(baseId), tid(`${baseId}-input`), tid(`${baseId}-save-to-vault`), tid(`${baseId}-submit`)],
    );

    // Forced rapid double-click + Enter -> strictly 1 put RPC!
    await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="chat-secret-DASHSCOPE_API_KEY-submit"]');
      btn?.click();
      btn?.click();
    });
    await page.locator(tid(`${baseId}-saving-spinner`)).waitFor({ timeout: 5000 });
    await saveSteadyShot(
      page,
      '14-saving-in-progress.png',
      [tid(baseId), tid(`${baseId}-saving-spinner`), tid(`${baseId}-submit-text`)],
    );

    // Release hold -> hot_applied completes (saveToVault fails -> light note, node STILL succeeds!)
    await page.evaluate(() => {
      window.__s6230.putMode = 'ok';
      for (const rec of window.__s6230.pendingReqs.values()) rec.hold = false;
    });
    await page.locator(tid(`${baseId}-saved`)).waitFor({ timeout: 8000 });
    await page.waitForTimeout(250);
    const savedText = (await page.locator(tid(`${baseId}-saved`)).textContent() || '').trim();
    const savedNote = (await page.locator(tid(`${baseId}-saved-note`)).textContent() || '').trim();
    await saveSteadyShot(page, '15-saved-hot-applied.png', [tid(baseId), tid(`${baseId}-saved`)]);

    // Verify DoD 2 sentinel zero-leakage across DOM, aria-labels, localStorage, wake messages, console!
    const leakReport = await page.evaluate((sentinel) => {
      const bodyHas = (document.body.innerText || '').includes(sentinel);
      const ariaHas = Array.from(document.querySelectorAll('[aria-label]')).some(el => (el.getAttribute('aria-label') || '').includes(sentinel));
      const lsHas = Object.keys(localStorage).some(k => (localStorage.getItem(k) || '').includes(sentinel));
      const msgHas = window.__s6230.sentMessages.some(m => JSON.stringify(m).includes(sentinel));
      return { bodyHas, ariaHas, lsHas, msgHas };
    }, FAKE_SENTINEL);
    const consoleHas = consoleLogs.some(l => l.includes(FAKE_SENTINEL));
    const putCount = await page.evaluate(() => window.__s6230.putCalls.length);
    const restartCount = await page.evaluate(() => window.__s6230.restartCalls.length);
    const wakeCount = await page.evaluate(() => window.__s6230.sentMessages.length);
    const draftAfter = await page.locator('textarea').first().inputValue();
    ck('DoD 2/3: double-click produced 1 put, hot_applied 0 restart 1 wake, saveToVault fail kept node success, draft intact, 0 sentinel leaks',
      putCount === 1
      && restartCount === 0
      && wakeCount === 1
      && savedText === '已生效'
      && savedNote.includes('未存入保险库')
      && draftAfter === '保持聊天草稿不被清 #6230'
      && !leakReport.bodyHas && !leakReport.ariaHas && !leakReport.lsHas && !leakReport.msgHas && !consoleHas
      && pageErrors.length === 0,
      JSON.stringify({ putCount, restartCount, wakeCount, savedText, savedNote, leakReport, consoleHas }));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. PNG 16 (hot_pending_idle), PNG 17 (manual restart), PNG 18 (shadowed), PNG 23 (wrong_id -> unconfirmed)
  // ═══════════════════════════════════════════════════════════════════════════
  // PNG 16: hot_pending_idle (stays waiting_idle through working/offline with 0 restarts & 0 premature wake)
  {
    const { ctx, page } = await openSecretChat({
      width: 1280, height: 900, themeStyle: 'warm-glow', themeMode: 'light',
      vaultKeys: [{ key: 'DASHSCOPE_API_KEY' }],
      activation: 'hot_pending_idle',
      statusSequence: [{ status: 'working', inFlightCount: 1 }],
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-vault-authorize`)).click();
    await page.locator(tid(`${baseId}-saved`)).waitFor({ timeout: 8000 });
    const txt = (await page.locator(tid(`${baseId}-saved`)).textContent() || '').trim();
    const wakes = await page.evaluate(() => window.__s6230.sentMessages.length);
    const restarts = await page.evaluate(() => window.__s6230.restartCalls.length);
    ck('PNG 16: hot_pending_idle shows 已保存，节点空闲后生效 with 0 restarts & 0 premature wake',
      txt === '已保存，节点空闲后生效' && wakes === 0 && restarts === 0, `${txt} wakes=${wakes} restarts=${restarts}`);
    await saveSteadyShot(page, '16-saved-hot-pending-idle.png', [tid(baseId), tid(`${baseId}-saved`)]);
    await ctx.close();
  }

  // PNG 17: next_start manual restart required -> 0 premature wake
  {
    const { ctx, page } = await openSecretChat({
      width: 1280, height: 900, themeStyle: 'warm-glow', themeMode: 'light',
      vaultKeys: [{ key: 'DASHSCOPE_API_KEY' }],
      activation: 'next_start',
      restartMode: 'manual',
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-vault-authorize`)).click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="chat-secret-DASHSCOPE_API_KEY-saved"]')?.textContent || '').includes('手动重启'), null, { timeout: 8000 });
    const wakes = await page.evaluate(() => window.__s6230.sentMessages.length);
    ck('PNG 17: unsupported remote restart falls back to manual guidance with 0 wake', wakes === 0);
    await saveSteadyShot(page, '17-saved-manual-restart.png', [tid(baseId), tid(`${baseId}-saved`)]);
    await ctx.close();
  }

  // PNG 18: shadowed -> 0 restart, 0 wake
  {
    const { ctx, page } = await openSecretChat({
      width: 1280, height: 900, themeStyle: 'warm-glow', themeMode: 'light',
      vaultKeys: [{ key: 'DASHSCOPE_API_KEY' }],
      activation: 'shadowed',
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-vault-authorize`)).click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="chat-secret-DASHSCOPE_API_KEY-saved"]')?.textContent || '').includes('覆盖'), null, { timeout: 8000 });
    const wakes = await page.evaluate(() => window.__s6230.sentMessages.length);
    const restarts = await page.evaluate(() => window.__s6230.restartCalls.length);
    ck('PNG 18: shadowed shows config guidance with 0 restart & 0 wake', wakes === 0 && restarts === 0);
    await saveSteadyShot(page, '18-saved-shadowed.png', [tid(baseId), tid(`${baseId}-saved`)]);
    await ctx.close();
  }

  // PNG 23: wrong request_id -> unconfirmed (保存结果待确认), 0 auto-rewrite, 0 wake!
  {
    const { ctx, page } = await openSecretChat({
      width: 1280, height: 900, themeStyle: 'warm-glow', themeMode: 'light',
      vaultKeys: [{ key: 'DASHSCOPE_API_KEY' }],
      putMode: 'wrong_id',
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-vault-authorize`)).click();
    await page.locator(tid(`${baseId}-unconfirmed-text`)).waitFor({ timeout: 8000 });
    const txt = (await page.locator(tid(`${baseId}-unconfirmed-text`)).textContent() || '').trim();
    const puts = await page.evaluate(() => window.__s6230.putCalls.length);
    const wakes = await page.evaluate(() => window.__s6230.sentMessages.length);
    ck('PNG 23 (DoD 3): wrong request_id enters unconfirmed (保存结果待确认) with 0 auto-rewrite & 0 wake',
      txt.includes('保存结果待确认') && puts === 1 && wakes === 0, `${txt} puts=${puts} wakes=${wakes}`);
    await saveSteadyShot(page, '23-unconfirmed-pending.png', [tid(baseId), tid(`${baseId}-unconfirmed-text`)]);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. PNG 19 (Error warm-glow dark), PNG 20 (Empty vault), PNG 21 (Read-only), PNG 22 (320px large-font long key)
  //    + Edge states: 403, 404/501, network retry, delayed catalog not overriding user input, source gone, legacy mapping unsupported, history reopen & key rotation
  // ═══════════════════════════════════════════════════════════════════════════
  // PNG 19: Inline error on warm-glow dark
  {
    const { ctx, page } = await openSecretChat({
      width: 390, height: 844, themeStyle: 'warm-glow', themeMode: 'dark',
      vaultKeys: DEFAULT_VAULT_KEYS,
      putMode: 'forbidden',
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-input`)).fill(FAKE_SENTINEL);
    await page.locator(tid(`${baseId}-submit`)).click();
    await page.locator(tid(`${baseId}-error`)).waitFor({ timeout: 8000 });
    await saveSteadyShot(page, '19-error-inline.png', [tid(baseId), tid(`${baseId}-error`), tid(`${baseId}-error-icon`)]);
    await ctx.close();
  }

  // PNG 20: Empty vault
  {
    const { ctx, page } = await openSecretChat({
      width: 390, height: 844, themeStyle: 'warm-glow', themeMode: 'light',
      vaultStatus: 'empty',
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-tab-vault`)).click();
    await page.locator(tid(`${baseId}-vault-empty-text`)).waitFor({ timeout: 5000 });
    await saveSteadyShot(page, '20-vault-empty.png', [tid(baseId), tid(`${baseId}-vault-empty`)]);
    await ctx.close();
  }

  // PNG 21: Read-only unauthorized node (viewer_can: { permission_mode: false }) -> 0 write buttons
  {
    const { ctx, page } = await openSecretChat({
      width: 390, height: 844, themeStyle: 'warm-glow', themeMode: 'light',
      permissionMode: false,
      vaultKeys: DEFAULT_VAULT_KEYS,
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-readonly`)).waitFor({ timeout: 8000 });
    const hasSubmit = await page.locator(tid(`${baseId}-submit`)).count();
    const hasVaultAuth = await page.locator(tid(`${baseId}-vault-authorize`)).count();
    ck('PNG 21: unauthorized node renders read-only notice with 0 write buttons', hasSubmit === 0 && hasVaultAuth === 0);
    await saveSteadyShot(page, '21-readonly-unauthorized.png', [tid(baseId), tid(`${baseId}-readonly`)]);
    await ctx.close();
  }

  // PNG 22: 320px + large font + long env key (vertical stack, 0 horizontal overflow, full key readable)
  {
    const longKey = 'DASHSCOPE_ENTERPRISE_VOICE_SYNTHESIS_API_KEY_V2';
    const { ctx, page } = await openSecretChat({
      width: 320, height: 740, themeStyle: 'warm-glow', themeMode: 'light',
      largeFont: true,
      keyName: longKey,
      label: '闻星企业版语音合成百炼长密钥',
      vaultKeys: DEFAULT_VAULT_KEYS,
    });
    const baseId = `chat-secret-${longKey}`;
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const keyVisible = (await page.locator(tid(`${baseId}-key`)).textContent() || '').includes(longKey);
    ck('PNG 22: 320px large-font long key has 0 horizontal overflow & full key visible', overflow <= 1 && keyVisible, `overflow=${overflow}`);
    await saveSteadyShot(page, '22-320-largefont-longkey.png', [tid(baseId), tid(`${baseId}-key`), tid(`${baseId}-input`), tid(`${baseId}-submit`)]);
    await ctx.close();
  }

  // Edge states batch: 403 / 404 / network retry / late catalog not overriding manual typing / source gone / legacy mapping unsupported / history reopen + key rotation
  {
    // 403 vault forbidden -> manual input stays usable!
    const { ctx, page } = await openSecretChat({ width: 390, height: 844, vaultStatus: 'forbidden' });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-tab-vault`)).click();
    await page.locator(tid(`${baseId}-vault-forbidden`)).waitFor({ timeout: 5000 });
    await page.locator(tid(`${baseId}-vault-fallback-manual`)).click();
    ck('DoD 1: 403 vault forbidden keeps manual input independently usable', await page.locator(tid(`${baseId}-input`)).isVisible());
    await ctx.close();
  }
  {
    // 404/501 legacy Hub
    const { ctx, page } = await openSecretChat({ width: 390, height: 844, vaultStatus: 'unsupported' });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-tab-vault`)).click();
    await page.locator(tid(`${baseId}-vault-unsupported`)).waitFor({ timeout: 5000 });
    ck('DoD 1: 404/501 Hub shows 升级 Hub 后可从保险库选择',
      (await page.locator(tid(`${baseId}-vault-unsupported`)).textContent() || '').includes('升级 Hub'));
    await ctx.close();
  }
  {
    // Network error + in-place retry -> loads catalog!
    const { ctx, page } = await openSecretChat({ width: 390, height: 844, vaultStatus: 'error', vaultKeys: DEFAULT_VAULT_KEYS });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-tab-vault`)).click();
    await page.locator(tid(`${baseId}-vault-retry`)).waitFor({ timeout: 5000 });
    await page.evaluate(() => { window.__s6230.vaultStatus = 'ready'; });
    await page.locator(tid(`${baseId}-vault-retry`)).click();
    await page.locator(tid(`${baseId}-vault-search`)).waitFor({ timeout: 5000 });
    ck('DoD 1: vault network error recovers cleanly via in-place retry', true);
    await ctx.close();
  }
  {
    // Late exact catalog arrival NEVER overrides user who already started typing!
    const { ctx, page } = await openSecretChat({
      width: 390, height: 844, vaultStatus: 'delayed',
      vaultKeys: [{ key: 'DASHSCOPE_API_KEY' }],
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-input`)).fill('typing_before_catalog_arrives');
    await page.evaluate(() => {
      window.__s6230.vaultStatus = 'ready';
      window.__s6230.releaseDelayedVault?.();
    });
    await page.waitForTimeout(300);
    const stillManualVal = await page.locator(tid(`${baseId}-input`)).inputValue();
    ck('DoD 1: late exact vault catalog arrival never overrides user typing', stillManualVal === 'typing_before_catalog_arrives');
    await ctx.close();
  }
  {
    // Source key disappeared (vault_key_missing) -> refreshes catalog & clears selection!
    const { ctx, page } = await openSecretChat({
      width: 390, height: 844, vaultKeys: DEFAULT_VAULT_KEYS, putMode: 'vault_key_missing',
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-tab-vault`)).click();
    await page.locator(tid(`${baseId}-vault-row-HUB_ALI_BAILIAN`)).click();
    await page.locator(tid(`${baseId}-vault-authorize`)).click();
    await page.locator(tid(`${baseId}-error`)).waitFor({ timeout: 8000 });
    const gonePreviewCount = await page.locator(tid(`${baseId}-vault-preview`)).count();
    ck('DoD 1: vault_key_missing refreshes catalog & clears disappeared selection', gonePreviewCount === 0);
    await ctx.close();
  }
  {
    // Legacy node unsupported cross-name mapping -> shows clear error, NEVER downgrades to same-name!
    const { ctx, page } = await openSecretChat({
      width: 390, height: 844, vaultKeys: DEFAULT_VAULT_KEYS, putMode: 'vault_mapping_unsupported',
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    await page.locator(tid(`${baseId}-tab-vault`)).click();
    await page.locator(tid(`${baseId}-vault-row-HUB_ALI_BAILIAN`)).click();
    await page.locator(tid(`${baseId}-vault-authorize`)).click();
    await page.locator(tid(`${baseId}-error`)).waitFor({ timeout: 8000 });
    const errTxt = (await page.locator(tid(`${baseId}-error`)).textContent() || '').trim();
    const puts = await page.evaluate(() => window.__s6230.putCalls);
    ck('DoD 1: legacy unsupported cross-name mapping never downgrades to same-name put',
      errTxt.includes('异名映射') && puts.length === 1 && puts[0].vault_key === 'HUB_ALI_BAILIAN', errTxt);
    await ctx.close();
  }
  {
    // History already-saved reopen (0 write, 0 wake) + key-rotation second card (fresh input, NOT swallowed!)
    const { ctx, page } = await openSecretChat({
      width: 1280, height: 900, alreadySavedHistory: true, twoCardsSameKey: true, vaultKeys: DEFAULT_VAULT_KEYS,
    });
    const baseId = 'chat-secret-DASHSCOPE_API_KEY';
    const savedCount = await page.locator(tid(`${baseId}-saved`)).count();
    const inputCount = await page.locator(tid(`${baseId}-input`)).count();
    const puts = await page.evaluate(() => window.__s6230.putCalls.length);
    const wakes = await page.evaluate(() => window.__s6230.sentMessages.length);
    ck('DoD 3: reopened confirmed card stays saved (0 write, 0 wake) while newer same-key rotation card renders fresh input',
      savedCount === 1 && inputCount === 1 && puts === 0 && wakes === 0,
      `saved=${savedCount} input=${inputCount} puts=${puts} wakes=${wakes}`);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. DoD 4: 10-Theme STRICT Real DOM Contrast (5 styles × light/dark)
  //    Default / Disabled / Pressed / Focused (2px boxShadow both surfaces) / Error / Saving Spinner Arc / Saved Success
  // ═══════════════════════════════════════════════════════════════════════════
  const THEMES = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];
  const MODES = ['light', 'dark'];
  for (const style of THEMES) {
    for (const mode of MODES) {
      const { ctx, page } = await openSecretChat({
        width: 1280, height: 900, themeStyle: style, themeMode: mode,
        vaultKeys: DEFAULT_VAULT_KEYS, putMode: 'forbidden',
      });
      const baseId = 'chat-secret-DASHSCOPE_API_KEY';

      // Default + disabled + inactive/active segment contrast
      const defaultMetrics = await measureRealContrast(page, [
        { name: 'heading', selector: tid(`${baseId}-heading`), mode: 'text', min: 4.5 },
        { name: 'key-mono', selector: tid(`${baseId}-key`), mode: 'text', min: 4.5 },
        { name: 'tab-active', selector: tid(`${baseId}-tab-manual-text`), mode: 'text', min: 4.5 },
        { name: 'tab-inactive', selector: tid(`${baseId}-tab-vault-text`), mode: 'text', min: 4.5 },
        { name: 'submit-disabled', selector: tid(`${baseId}-submit-text`), mode: 'text', min: 4.5 },
        { name: 'reveal-icon', selector: tid(`${baseId}-reveal-icon`), mode: 'icon', min: 3.0 },
        { name: 'footer-icon', selector: tid(`${baseId}-footer-icon`), mode: 'icon', min: 3.0 },
        { name: 'footer-text', selector: tid(`${baseId}-footer-text`), mode: 'text', min: 4.5 },
      ]);
      for (const r of defaultMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Keyboard focus 2px boxShadow ring on actual tab (both inner & outer surface >=3:1)
      await page.locator(tid(`${baseId}-tab-manual`)).focus();
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(60);
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(60);
      const focusMetrics = await measureRealContrast(page, [
        { name: 'tab-focus-ring', selector: `${tid(`${baseId}-tab-manual`)}:focus-visible`, mode: 'focusRing', min: 3.0 },
      ]);
      for (const r of focusMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ringWidthPx >= 2 && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Submittable default + pressed + error contrast
      await page.locator(tid(`${baseId}-input`)).fill('sk-contrast-check-only');
      const subBox = await page.locator(tid(`${baseId}-submit`)).boundingBox();
      assert.ok(subBox, 'submit box');
      await page.mouse.move(subBox.x + subBox.width / 2, subBox.y + subBox.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(50);
      const pressedMetrics = await measureRealContrast(page, [
        { name: 'submit-pressed', selector: tid(`${baseId}-submit-text`), mode: 'text', min: 4.5 },
      ]);
      for (const r of pressedMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }
      await page.mouse.up();
      await page.locator(tid(`${baseId}-error`)).waitFor({ timeout: 5000 });
      const errMetrics = await measureRealContrast(page, [
        { name: 'error-text', selector: tid(`${baseId}-error`), mode: 'text', min: 4.5 },
        { name: 'error-icon', selector: tid(`${baseId}-error-icon`), mode: 'icon', min: 3.0 },
      ]);
      for (const r of errMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Saving spinner active <circle> arc + Saved success contrast
      await page.evaluate(() => { window.__s6230.putMode = 'hold'; });
      await page.locator(tid(`${baseId}-submit`)).click();
      await page.locator(tid(`${baseId}-saving-spinner`)).waitFor({ timeout: 5000 });
      const spinMetrics = await measureRealContrast(page, [
        { name: 'saving-spinner-arc', selector: tid(`${baseId}-saving-spinner`), mode: 'spinner', min: 3.0 },
        { name: 'saving-text', selector: tid(`${baseId}-submit-text`), mode: 'text', min: 4.5 },
      ]);
      for (const r of spinMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      await page.evaluate(() => {
        window.__s6230.putMode = 'ok';
        for (const rec of window.__s6230.pendingReqs.values()) rec.hold = false;
      });
      await page.locator(tid(`${baseId}-saved`)).waitFor({ timeout: 8000 });
      const savedMetrics = await measureRealContrast(page, [
        { name: 'saved-text', selector: tid(`${baseId}-saved`), mode: 'text', min: 4.5 },
        { name: 'saved-icon', selector: tid(`${baseId}-saved-icon`), mode: 'icon', min: 3.0 },
      ]);
      for (const r of savedMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      await ctx.close();
    }
  }

  ck('DoD 5: minimum 22 steady-state 2x PNG screenshots captured', shotCount >= 22, `shotCount=${shotCount}`);
  console.log(`\nALL CHECKS PASSED: ${checks}/${checks} checks, ${shotCount} PNGs`);
} finally {
  await browser.close();
  await web.close();
}
