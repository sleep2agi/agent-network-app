// @ts-nocheck -- repository test scripts run directly under Bun; the app
// tsconfig intentionally excludes Node ambient types.
// #6235 回归单测：
// 1. fetchHostSupervisors 首次命中 Request cancelled / 超时时，自动绕过连接池静默重试 1 次成功；
// 2. 重试仍失败时经 friendlyNetworkErrorText 转为中文可读提示，绝不裸露英文 "Request cancelled"；
// 3. 非中断类网络错误不盲目重试并转为友好中文文案，HTTP 404/500/旧 Hub 契约不受影响；
// 4. LocalQuickCreateScreen 切至轻量作用域 fetchScopedStatus（?light=1&network_id=...）且错误兜底翻译；
// 5. src-tauri/src/hub_http.rs HTTP/2 保活总窗口 < 12s，消除 25s vs 12s 超时倒挂。
import { readFileSync } from 'node:fs';
import {
  fetchHostSupervisors,
  fetchScopedStatus,
  type HubConfig,
} from './api';
import { clearConditionalReads } from './conditional-get';
import { clearSwrMemoryCaches } from './swr-cache';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    passed++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

const cfg: HubConfig = {
  profileId: 'prof_6235',
  serverUrl: 'https://hub-6235.example.test',
  token: 'tok_6235_dummy',
  networkId: 'net_6235',
};

const daemonSample = {
  daemon_node_id: 'd_local_6235',
  alias: 'win-laptop',
  hostname: 'WIN-LAPTOP',
  online: true,
  can_create_nodes: true,
  runtimes_supported: ['claude-code-cli', 'codex-app-server'],
};

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

// ── 1. Non-Tauri: first Request cancelled retries once and succeeds; double cancel -> friendly Chinese ──
{
  const origFetch = globalThis.fetch;
  try {
    let attempts = 0;
    const seenInitKeys: string[][] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      attempts++;
      seenInitKeys.push(Object.keys(init ?? {}));
      if (attempts === 1) throw new Error('Request cancelled');
      return jsonRes({ ok: true, count: 1, daemons: [daemonSample] });
    }) as typeof fetch;

    const okRes = await fetchHostSupervisors(cfg, { timeoutMs: 300 });
    ck('fetchHostSupervisors 首次 Request cancelled 自动静默重试 1 次并成功返回主机列表',
      attempts === 2
      && okRes.ok === true
      && okRes.count === 1
      && okRes.daemons[0]?.daemon_node_id === 'd_local_6235',
      { attempts, okRes });
    ck('重试透传到标准 fetch 时不泄漏自定义 bypassPool/timeoutMs 字段',
      seenInitKeys.every(keys => !keys.includes('bypassPool') && !keys.includes('timeoutMs')),
      seenInitKeys);

    // Both attempts cancelled -> friendly Chinese, NEVER raw "Request cancelled"
    attempts = 0;
    globalThis.fetch = (async () => {
      attempts++;
      throw new Error('Request cancelled');
    }) as typeof fetch;
    const failCancel = await fetchHostSupervisors(cfg, { timeoutMs: 300 });
    ck('两次均 Request cancelled 仅重试 1 次（总计 2 次）并返回友好中文超时提示，绝不裸露英文',
      attempts === 2
      && failCancel.ok === false
      && failCancel.unconfirmed === false
      && failCancel.error.includes('超时')
      && !/request\s+cancel/i.test(failCancel.error),
      { attempts, failCancel });

    // Non-abort network error -> no duplicate retry, friendly Chinese error
    attempts = 0;
    globalThis.fetch = (async () => {
      attempts++;
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    const failNet = await fetchHostSupervisors(cfg, { timeoutMs: 300 });
    ck('非中断类网络失败不盲目重试，直接返回友好中文连不上服务端文案',
      attempts === 1
      && failNet.ok === false
      && failNet.error.includes('连不上服务端')
      && !/failed to fetch/i.test(failNet.error),
      { attempts, failNet });

    // HTTP 500 & 404 contracts stay intact (0 retries)
    attempts = 0;
    globalThis.fetch = (async () => {
      attempts++;
      return jsonRes({ ok: false }, 500);
    }) as typeof fetch;
    const fail500 = await fetchHostSupervisors(cfg, { timeoutMs: 300 });
    ck('HTTP 500 保持原样返回且不触发无意义重试',
      attempts === 1 && fail500.ok === false && fail500.unconfirmed === false && fail500.error === 'HTTP 500',
      { attempts, fail500 });

    attempts = 0;
    globalThis.fetch = (async () => {
      attempts++;
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
    const fail404 = await fetchHostSupervisors(cfg, { timeoutMs: 300 });
    ck('HTTP 404 仍识别为旧版 Hub（unconfirmed: true）且不重试',
      attempts === 1 && fail404.ok === false && fail404.unconfirmed === true,
      { attempts, fail404 });
  } finally {
    globalThis.fetch = origFetch;
  }
}

// ── 2. Tauri desktop: hung half-open pooled_fetch aborts -> retry bypasses pool via plugin-http ──
{
  const g = globalThis as any;
  const hadWindow = 'window' in g;
  const origWindow = g.window;
  g.window = g;
  try {
    const calls: { cmd: string; args: any }[] = [];
    let rid = 0;
    const payloadBytes = [...new TextEncoder().encode(JSON.stringify({ ok: true, count: 1, daemons: [daemonSample] })), 0];

    g.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args: any) => {
        calls.push({ cmd, args });
        if (cmd === 'pooled_fetch') {
          // Simulate a half-open HTTP/2 socket that stalls until JS withTimeout aborts it.
          return new Promise(() => {});
        }
        if (cmd === 'plugin:http|fetch') return ++rid;
        if (cmd === 'plugin:http|fetch_send') {
          return {
            status: 200,
            statusText: 'OK',
            url: `${cfg.serverUrl}/api/host-supervisors?network_id=${cfg.networkId}`,
            headers: [['content-type', 'application/json']],
            rid: ++rid,
          };
        }
        if (cmd === 'plugin:http|fetch_read_body') {
          const readCount = calls.filter(c => c.cmd === cmd).length;
          return readCount === 1 ? payloadBytes : [1];
        }
        return null;
      },
      transformCallback: () => 1,
    };

    const recovered = await fetchHostSupervisors(cfg, { timeoutMs: 40 });
    const pooledCalls = calls.filter(c => c.cmd === 'pooled_fetch');
    const pluginCalls = calls.filter(c => c.cmd === 'plugin:http|fetch');
    ck('Tauri 桌面端 pooled_fetch 半开卡死超时后，自动绕过复用池走 plugin-http 新连接重试成功',
      recovered.ok === true
      && recovered.count === 1
      && recovered.daemons[0]?.alias === 'win-laptop'
      && pooledCalls.length === 1
      && typeof pooledCalls[0]?.args?.request?.timeoutMs === 'number'
      && pluginCalls.length === 1,
      { recovered, pooledCallsCount: pooledCalls.length, pluginCallsCount: pluginCalls.length, pooledReq: pooledCalls[0]?.args?.request });
  } finally {
    delete g.__TAURI_INTERNALS__;
    if (hadWindow) g.window = origWindow;
    else delete g.window;
  }
}

// ── 3. LocalQuickCreateScreen uses lightweight scoped status (?light=1&network_id=...) and friendly errors ──
{
  const origFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedUrls.push(String(input));
    return jsonRes({
      sessions: [
        { alias: 'Claude助手1', status: 'idle', node_id: 'n_1', network_id: 'net_6235' },
        { alias: 'Codex助手1', status: 'busy', node_id: 'n_2', network_id: 'net_6235' },
      ],
    });
  }) as typeof fetch;
  try {
    clearSwrMemoryCaches();
    clearConditionalReads();
    const status = await fetchScopedStatus(cfg);
    const aliases = (status?.sessions ?? []).map(s => s.alias);
    ck('fetchScopedStatus 请求 /api/status?light=1&network_id=... 且完整保留 s.alias 字段',
      requestedUrls[0] === `${cfg.serverUrl}/api/status?light=1&network_id=net_6235`
      && aliases.includes('Claude助手1')
      && aliases.includes('Codex助手1'),
      { requestedUrls, aliases });
  } finally {
    globalThis.fetch = origFetch;
    clearSwrMemoryCaches();
    clearConditionalReads();
  }

  const quickCreateSrc = readFileSync(new URL('./LocalQuickCreateScreen.tsx', import.meta.url), 'utf8');
  ck('LocalQuickCreateScreen loadAll 使用 fetchScopedStatus(cfg) 而非跨网 fetchStatus(cfg)',
    quickCreateSrc.includes('fetchScopedStatus(cfg)') && !quickCreateSrc.includes('fetchStatus(cfg)'));
  ck('LocalQuickCreateScreen loadError 经 friendlyNetworkErrorText 兜底翻译，不裸露 String(err)',
    quickCreateSrc.includes('friendlyNetworkErrorText(err,')
    && !quickCreateSrc.includes('setLoadError(String(err))'));
}

// ── 4. Rust hub_http.rs keep-alive window strictly below 12s JS timeout ──
{
  const hubHttpSrc = readFileSync(new URL('../src-tauri/src/hub_http.rs', import.meta.url), 'utf8');
  const intervalMatch = hubHttpSrc.match(/const HTTP2_KEEP_ALIVE_INTERVAL:\s*Duration\s*=\s*Duration::from_secs\((\d+)\)/);
  const timeoutMatch = hubHttpSrc.match(/const HTTP2_KEEP_ALIVE_TIMEOUT:\s*Duration\s*=\s*Duration::from_secs\((\d+)\)/);
  const intervalSecs = intervalMatch ? Number(intervalMatch[1]) : NaN;
  const timeoutSecs = timeoutMatch ? Number(timeoutMatch[1]) : NaN;
  ck('hub_http.rs HTTP/2 保活探测总窗口（interval + timeout）严格小于 12s 前端超时阈值',
    Number.isFinite(intervalSecs)
    && Number.isFinite(timeoutSecs)
    && intervalSecs > 0
    && timeoutSecs > 0
    && intervalSecs + timeoutSecs < 12,
    { intervalSecs, timeoutSecs });
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
