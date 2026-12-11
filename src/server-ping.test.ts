// #5429:服务器页「版本」从 /health 的 version 读(现在的 Hub 没有 /api/version)，手机/宽屏主机负载均不裁掉「核」单位。
import { readFileSync } from 'node:fs';
import { healthVersion } from './server-ping';
const cases: [string, string | undefined][] = [
  ['{"ok":true,"version":"0.9.0-preview.295"}', '0.9.0-preview.295'],
  ['{"ok":true,"version":"v0.9.0-preview.295"}', '0.9.0-preview.295'],
  ['<html>redirect</html>', undefined],
  ['{"version":"deployment_label"}', undefined],
  ['{}', undefined],
];
let failed = 0;
let passed = 0;
for (const [body, want] of cases) {
  const got = healthVersion(body);
  if (got !== want) { failed++; console.log(`✗ healthVersion(${body}) = ${got}, want ${want}`); }
  else passed++;
}
const serverSrc = readFileSync(new URL('./ServerScreen.tsx', import.meta.url), 'utf8');
const wideWraps = /styles\.meterDetail\}\s+numberOfLines=\{2\}/.test(serverSrc);
const phoneWraps = /styles\.meterValuePhone\}\s+numberOfLines=\{2\}/.test(serverSrc);
if (!wideWraps) { failed++; console.log('✗ ServerScreen wide meterDetail must allow 2 lines'); } else passed++;
if (!phoneWraps) { failed++; console.log('✗ ServerScreen phone meterValuePhone must allow 2 lines so CPU load unit「核」is not truncated'); } else passed++;
const total = passed + failed;
console.log(failed ? `server-ping: ${failed} failed (${passed}/${total})` : `server-ping: ${passed}/${total} passed`);
if (failed) process.exit(1);
