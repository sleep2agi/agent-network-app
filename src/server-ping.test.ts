// #5429:服务器页「版本」从 /health 的 version 读(现在的 Hub 没有 /api/version)，RTT 与降级逻辑覆盖，手机/宽屏主机负载均不裁掉「核」单位。
import { readFileSync } from 'node:fs';
import { healthVersion, probeHealth, resolveHubMetrics } from './server-ping';
import type { HubConfig } from './api';

let failed = 0;
let passed = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  if (ok) passed++;
  else { failed++; console.log(`✗ ${name}${extra ? ` (${extra})` : ''}`); }
};

const cases: [string, string | undefined][] = [
  ['{"ok":true,"version":"0.9.0-preview.295"}', '0.9.0-preview.295'],
  ['{"ok":true,"version":"v0.9.0-preview.295"}', '0.9.0-preview.295'],
  ['{"ok":true,"version":"V0.9.4"}', '0.9.4'],
  ['{"ok":true,"server_version":"0.9.4"}', '0.9.4'],
  ['{"ok":true,"version":"deployment_label","server_version":"0.9.4"}', '0.9.4'],
  ['<html>redirect</html>', undefined],
  ['{"version":"deployment_label"}', undefined],
  ['{}', undefined],
];
for (const [body, want] of cases) {
  const got = healthVersion(body);
  ck(`healthVersion(${body})`, got === want, `got=${got} want=${want}`);
}

const cfg: HubConfig = { serverUrl: 'https://hub.example.test/', token: 'tok_test' };

// probeHealth: valid /health returns both measured RTT and normalized version
{
  let t = 1000;
  const now = () => t;
  const fakeFetch = (async (input: RequestInfo | URL) => {
    ck('probeHealth trims trailing slash before /health', String(input) === 'https://hub.example.test/health', String(input));
    t += 37;
    return new Response(JSON.stringify({ ok: true, version: 'v0.9.4' }), { status: 200 });
  }) as unknown as typeof fetch;
  const res = await probeHealth(cfg, now, fakeFetch);
  ck('probeHealth returns RTT + version on 200', res.ms === 37 && res.version === '0.9.4', JSON.stringify(res));
}

// probeHealth: 200 without version still returns RTT (no version)
{
  let t = 2000;
  const fakeFetch = (async () => {
    t += 19;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  const res = await probeHealth(cfg, () => t, fakeFetch);
  ck('probeHealth returns RTT even when version field absent', res.ms === 19 && res.version === undefined, JSON.stringify(res));
}

// probeHealth: non-2xx and network error degrade cleanly to { ms: null, version: undefined }
{
  const res502 = await probeHealth(cfg, () => 0, (async () => new Response('bad gateway', { status: 502 })) as unknown as typeof fetch);
  ck('probeHealth returns null/undefined on non-2xx', res502.ms === null && res502.version === undefined, JSON.stringify(res502));
  const resErr = await probeHealth(cfg, () => 0, (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch);
  ck('probeHealth returns null/undefined on network throw', resErr.ms === null && resErr.version === undefined, JSON.stringify(resErr));
}

// resolveHubMetrics: connected, proxy-blocked /health fallback, transient miss, upgrade, disconnected
{
  const fresh = resolveHubMetrics({ ok: true, probe: { ms: 28, version: '0.9.4' }, statusRttMs: 55, prevVersion: undefined });
  ck('resolveHubMetrics prefers /health RTT and version', fresh.version === '0.9.4' && fresh.latency === 28 && !fresh.needLegacyVersion, JSON.stringify(fresh));

  const proxyBlocked = resolveHubMetrics({ ok: true, probe: { ms: null, version: undefined }, statusRttMs: 64, prevVersion: undefined });
  ck('resolveHubMetrics falls back to status RTT when /health blocked and requests legacy version once',
    proxyBlocked.version === undefined && proxyBlocked.latency === 64 && proxyBlocked.needLegacyVersion,
    JSON.stringify(proxyBlocked));

  const transientMiss = resolveHubMetrics({ ok: true, probe: { ms: 22, version: undefined }, statusRttMs: 40, prevVersion: '0.9.4' });
  ck('resolveHubMetrics keeps known version on transient probe miss without spamming legacy /api/version',
    transientMiss.version === '0.9.4' && transientMiss.latency === 22 && !transientMiss.needLegacyVersion,
    JSON.stringify(transientMiss));

  const upgraded = resolveHubMetrics({ ok: true, probe: { ms: 18, version: '0.9.5' }, statusRttMs: 30, prevVersion: '0.9.4' });
  ck('resolveHubMetrics updates version when Hub upgrades in place',
    upgraded.version === '0.9.5' && upgraded.latency === 18 && !upgraded.needLegacyVersion,
    JSON.stringify(upgraded));

  const offline = resolveHubMetrics({ ok: false, probe: { ms: 12, version: '0.9.4' }, statusRttMs: null, prevVersion: '0.9.4' });
  ck('resolveHubMetrics clears latency and skips legacy version when disconnected',
    offline.version === '0.9.4' && offline.latency === null && !offline.needLegacyVersion,
    JSON.stringify(offline));
}

const serverSrc = readFileSync(new URL('./ServerScreen.tsx', import.meta.url), 'utf8');
ck('ServerScreen exposes server-version testID', serverSrc.includes('testID="server-version"'));
ck('ServerScreen resolves Hub metrics via resolveHubMetrics', serverSrc.includes('resolveHubMetrics('));
ck('ServerScreen wide meterDetail must allow 2 lines', /styles\.meterDetail\}\s+numberOfLines=\{2\}/.test(serverSrc));
ck('ServerScreen phone meterValuePhone must allow 2 lines so CPU load unit「核」is not truncated', /styles\.meterValuePhone\}\s+numberOfLines=\{2\}/.test(serverSrc));

const total = passed + failed;
console.log(failed ? `server-ping: ${failed} failed (${passed}/${total})` : `server-ping: ${passed}/${total} passed`);
if (failed) process.exit(1);
