/**
 * 安卓端应用内更新:国内镜像(ModelScope)优先、GitHub 兜底 → 下载 universal APK(可续传、带进度)
 * → sha256 校验 → 系统安装器。
 *
 * 检查顺序(0.2.100 真机「检查更新失败：GitHub 限流」之后改的):
 *   1. 并行读两个镜像 VERSION 和官网 latest.json 的版本信号(各 10 s)。官网头缺失/fallback/失败不参与；
 *      仅官网高于两个镜像且高于已装版本时，视为镜像包未同步，进入原有 GitHub 兜底。
 *      取较高的那个(同版本取 desktop);读不到/认不出的那个不参与。都不比当前新 → 已是最新,**不再问 GitHub**。
 *   2. 更新 → desktop 通道:desktop/<ver>/SHA256SUMS(必需)+ HEAD APK(大小,可缺);
 *      安卓通道:android/agent-network-<ver>.apk.sha256(必需,缺了报错不装)+ HEAD APK。
 *      本版说明(可缺,永远不挡更新):两个通道都并行读 android/<ver>/notes.md 与 desktop/<ver>/latest.json,
 *      按通道定先后;都没有才按 tag 问一次 GitHub release 正文;还没有 → 空,更新页给「查看更新说明」链接。
 *   3. desktop 通道 incomplete(VERSION 新、SHA256SUMS 无 APK)时先问安卓通道同一版;安卓通道有 sha
 *      就给出可装的包(0.2.230+ APK 常只在 android/,不在 desktop/)。
 *   4. 只有两种情况才打 GitHub REST(未登录每 IP 每小时 60 次):镜像本身失败(网络/超时/非 2xx/格式不对),
 *      或两个通道都还没有可校验的安卓包。
 *   两个 VERSION 都读不到/认不出也算「镜像本身失败」。
 *   不让每次检查都打 GitHub，避免 0.2.100 的配额事故；官网只提供服务端代查的版本信号。
 *   安卓通道仍负责独立发布
 *   (发版时安卓包、sha、android/latest/VERSION 由 modelscope-android-publish 一次写入)。
 * 下载:镜像带版本号的路径优先,硬失败(HTTP 错误/网络错误/校验不符)换 GitHub 资产直链;停滞则保留断点、下次续传同一来源。
 *
 * 纯逻辑在 android-update-core.ts;这里只是把它接到 expo-file-system / expo-intent-launcher 上,
 * 并维护一个给设置页和更新弹窗共用的状态(形状同 desktop-updater:snapshot + subscribe)。
 * 原生模块全部惰性 import —— 桌面/Web/iOS 的包里这个文件只会被引用,不会被执行。
 */
import { atLeast } from './update-check-state';
import {
  ANDROID_CHANNEL_VERSION_URL,
  ANDROID_LATEST_RELEASE_API,
  APK_MIME,
  MIRROR_LATEST_APK_URL,
  MIRROR_VERSION_URL,
  UNKNOWN_SOURCES_SETTINGS_DATA,
  androidChannelApkUrl,
  androidChannelNotesUrl,
  androidChannelShaUrl,
  apkCacheFileName,
  compareVersions,
  downloadErrorReason,
  downloadPercent,
  evaluateAndroidChannel,
  evaluateAndroidRelease,
  evaluateMirror,
  githubRateLimit,
  githubReleaseByTagApi,
  mirrorApkUrl,
  mirrorManifestUrl,
  mirrorSumsUrl,
  notesFromMirrorManifest,
  parseAndroidChannelSha,
  parseMirrorVersion,
  parseSha256Sums,
  type AndroidReleaseVerdict,
  type AndroidUpdateState,
  type ApkAsset,
  type RouteAttempt,
} from './android-update-core';
import { notesCoverVersion } from './release-notes';
import { sha256Chunked } from './sha256';
import { alternateApkRoute, apkUrlFor, apkUrlForAsset, createRoutePrefsStore, createSpeedTracker, memoryRouteStorage, otherRoute, routeOrder, type RoutePrefsStore, type UpdateRoute } from './update-route';
import { routePrefs } from './update-route-prefs';
export type { AndroidUpdateState } from './android-update-core';

type Release = { version: string; notes: string; apk: ApkAsset; releaseUrl: string; checkRoute?: UpdateRoute };

let state: AndroidUpdateState = { kind: 'idle' };
let lastCheckedAt: number | undefined;
let checkInFlight: Promise<AndroidUpdateState> | undefined;
let resumable: any;
let resumableVersion: string | undefined;
let resumableUrl: string | undefined;
/** 本版本下一次从来源顺序里的第几个开始下(0 = 首选)。停滞续传时保持不变;全部失败后回到 0。 */
let sourceIndex = 0;
/** 版本 + 首选来源;任一变了就从首选重新来。 */
let sourceKey: string | undefined;
/** 这个版本在镜像上下载失败过(浏览器下载改给 GitHub 地址)。 */
let mirrorFailedFor: string | undefined;
/** #7001: 用户在下载中手动选中的线路（绑定版本号）；以及防旧下载回调竞态的代际号。 */
let preferredRoute: UpdateRoute | undefined;
let preferredRouteVersion: string | undefined;
let downloadGeneration = 0;
let clockNow: () => number = () => Date.now();
let prefs: RoutePrefsStore = routePrefs;
/** DownloadResumable 的进度回调在创建时就定死了;续传时要换成新一轮的处理函数(停滞计时器在里面)。 */
let progressRef: ((p: { totalBytesWritten: number; totalBytesExpectedToWrite: number }) => void) | undefined;
let dismissed = false;
const listeners = new Set<() => void>();

/** 原生依赖:生产里惰性 import;ck 测试注入假的(expo 原生模块在 bun 里加载不了)。 */
type Deps = {
  FileSystem: any;
  IntentLauncher: any;
  openURL: (url: string) => Promise<unknown>;
  /** 文件 → 小写 hex sha256。 */
  hashFile: (fileUri: string, size: number | undefined) => Promise<string>;
};
let testDeps: Deps | undefined;
let stallMs = 45_000;
async function deps(): Promise<Deps> {
  if (testDeps) return testDeps;
  const FileSystem = await import('expo-file-system/legacy');
  const IntentLauncher = await import('expo-intent-launcher');
  const { openExternal } = await import('./open-external');
  return { FileSystem, IntentLauncher, openURL: url => openExternal(url), hashFile: (uri, size) => hashApkFile(FileSystem, uri, size) };
}

/**
 * 算 APK 的 sha256。首选原生(expo-crypto → java.security.MessageDigest,77 MB 不到一秒);
 * 原生那条路不可用(模块没链进来、内存不够)才退回纯 JS 分块 —— 实测 Hermes 解释器约 2 MB/s,
 * 77 MB 要半分钟以上,所以只当兜底。两条都失败就抛:算不出来 ≠ 校验通过。
 */
async function hashApkFile(FileSystem: any, fileUri: string, size: number | undefined): Promise<string> {
  try {
    const [{ File }, Crypto] = await Promise.all([import('expo-file-system'), import('expo-crypto')]);
    const bytes = await new File(fileUri).bytes();
    const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  } catch (error: any) {
    console.warn('[android-update] native sha256 unavailable, hashing in JS', error?.message || error);
  }
  const total = size ?? (await FileSystem.getInfoAsync(fileUri))?.size;
  if (!total) throw new Error('cannot verify: unknown file size');
  const CHUNK = 3 * 256 * 1024; // 3 的倍数:base64 分段互不跨界
  const { base64ToBytes } = await import('./sha256');
  return sha256Chunked(total, CHUNK, async (position, length) =>
    base64ToBytes(await FileSystem.readAsStringAsync(fileUri, { encoding: 'base64', position, length })));
}

const publish = (next: AndroidUpdateState) => {
  state = next;
  listeners.forEach(listener => listener());
  return next;
};

export const androidUpdateSnapshot = () => state;
export const androidUpdateLastCheckedAt = () => lastCheckedAt;
export const androidUpdatePromptDismissed = () => dismissed;
export const subscribeAndroidUpdates = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const releaseOf = (s: AndroidUpdateState): Release | undefined =>
  'apk' in s ? { version: s.version, notes: s.notes, apk: s.apk, releaseUrl: s.releaseUrl, checkRoute: s.checkRoute } : undefined;

/** 这次下载依次要走的来源(总是两个,首选在前)。 */
export function androidDownloadRoutes(): [UpdateRoute, UpdateRoute] {
  const rel = releaseOf(state);
  if (rel && preferredRoute && preferredRouteVersion === rel.version) {
    return [preferredRoute, otherRoute(preferredRoute)];
  }
  return routeOrder(prefs.snapshot().lastGood, rel?.checkRoute ?? rel?.apk.source ?? null);
}

/** 关掉弹窗(稍后再说)。下载中关不掉 —— 那时弹窗上没有这个按钮。 */
export function dismissAndroidUpdate() {
  dismissed = true;
  listeners.forEach(listener => listener());
}

class CheckError extends Error {
  constructor(message: string, readonly rateLimitResetAt?: number) { super(message); }
}

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs: number) {
  const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
  const timer = setTimeout(() => controller?.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller?.signal });
  } catch (error: any) {
    if (error?.name === 'AbortError') throw new Error('timeout');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 镜像上的小文本文件;非 2xx 抛。body 也在超时里(一个吐一半就卡住的连接不能把检查挂住)。 */
async function mirrorText(fetchImpl: typeof fetch, url: string, timeoutMs: number): Promise<string> {
  return withTimeout((async () => {
    const res = await fetchWithTimeout(fetchImpl, url, { headers: { 'Cache-Control': 'no-cache' } }, timeoutMs);
    if (!res.ok) throw new Error(`mirror ${res.status}`);
    return await res.text();
  })(), timeoutMs);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })])
    .finally(() => { if (timer) clearTimeout(timer); });
}

const DEFAULT_TIMEOUTS = { mirror: 10_000, extras: 8_000, github: 15_000 };
let timeouts = { ...DEFAULT_TIMEOUTS };

type MirrorResult = ReturnType<typeof evaluateMirror>;

/** 一个通道的 VERSION;读不到或认不出 → null(另一个通道还能回答)。 */
async function mirrorVersion(fetchImpl: typeof fetch, url: string): Promise<string | null> {
  try {
    const version = parseMirrorVersion(await mirrorText(fetchImpl, url, timeouts.mirror));
    if (!version) console.warn('[android-update] mirror VERSION unparseable', url);
    return version;
  } catch (error) {
    const message = (error as any)?.message || String(error);
    // 404 = 这个通道还没建(安卓通道首次发布前就是这样),不是故障,不刷日志。
    if (message !== 'mirror 404') console.warn('[android-update] mirror VERSION unavailable', url, message);
    return null;
  }
}

// Server-side release lookup: never spend the phone's GitHub API quota just to
// compare versions. A fallback response is not an independent freshness signal.
async function officialVersion(fetchImpl: typeof fetch): Promise<string | null> {
  try {
    return await withTimeout((async () => {
      const res = await fetchWithTimeout(fetchImpl, 'https://anet.sh/desktop/update/latest.json', {}, timeouts.mirror);
      const source = res.headers?.get?.('X-Anet-Update-Source')?.trim();
      if (!res.ok || !source || source.toLowerCase() === 'fallback') return null;
      const body = await res.json();
      return typeof body?.version === 'string' ? parseMirrorVersion(body.version) : null;
    })(), timeouts.mirror);
  } catch { return null; }
}

/** 镜像 HEAD 安装包拿大小;拿不到 = undefined(大小只用于进度和完整性,不挡更新)。 */
function mirrorSize(fetchImpl: typeof fetch, url: string): Promise<number | undefined> {
  return withTimeout(fetchWithTimeout(fetchImpl, url, { method: 'HEAD' }, timeouts.extras), timeouts.extras)
    .then(res => (res.ok ? Number(res.headers?.get?.('content-length')) : NaN))
    .then(n => (Number.isFinite(n) && n > 0 ? n : undefined))
    .catch(() => undefined);
}

async function checkMirror(fetchImpl: typeof fetch, currentVersion: string): Promise<MirrorResult> {
  const [desktop, android, official] = await Promise.all([
    mirrorVersion(fetchImpl, MIRROR_VERSION_URL),
    mirrorVersion(fetchImpl, ANDROID_CHANNEL_VERSION_URL),
    officialVersion(fetchImpl),
  ]);
  if (official && compareVersions(official, currentVersion) === 1
    && (!desktop || compareVersions(official, desktop) === 1)
    && (!android || compareVersions(official, android) === 1)) {
    return { kind: 'incomplete', version: official };
  }
  if (!desktop && !android) throw new Error('mirror VERSION unavailable or unparseable on both channels');
  if (android && (!desktop || compareVersions(android, desktop) === 1)) return checkAndroidChannel(fetchImpl, android, currentVersion);
  const desktopResult = await checkDesktopChannel(fetchImpl, desktop!, currentVersion);
  // desktop/latest/VERSION 已前进、但 desktop/<ver>/SHA256SUMS 还没有 APK(0.2.230+ 起 APK 只走
  // modelscope-android-publish → android/,不再挂到 GitHub release / desktop 镜像)。同版本 tie 走
  // desktop 时会卡在 incomplete →「正在同步」红字。桌面通道 incomplete 时改问安卓通道同一版:
  // sha 在就给出可装的包;sha 也不在才把 incomplete 交给 resolveUpdate 去问 GitHub。
  if (desktopResult.kind === 'incomplete') {
    const fromAndroid = await checkAndroidChannel(fetchImpl, desktopResult.version, currentVersion);
    if (fromAndroid.kind === 'available') return fromAndroid;
  }
  return desktopResult;
}

/** 镜像上 android/<ver>/notes.md:只在它确实含这一版的段落时才用。 */
function androidNotes(fetchImpl: typeof fetch, version: string): Promise<string> {
  return mirrorText(fetchImpl, androidChannelNotesUrl(version), timeouts.extras)
    .then(text => (notesCoverVersion(text, version) ? text.trim() : ''))
    .catch(() => '');
}

/** 镜像上 desktop/<ver>/latest.json 的 notes:同上。 */
function desktopNotes(fetchImpl: typeof fetch, version: string): Promise<string> {
  return mirrorText(fetchImpl, mirrorManifestUrl(version), timeouts.extras)
    .then(text => notesFromMirrorManifest(JSON.parse(text), version))
    .then(notes => (notesCoverVersion(notes, version) ? notes : ''))
    .catch(() => '');
}

/** 两个镜像来源,按通道定先后(见 android-update-core.ts 文件头);并行取,按顺序挑第一个有这一版说明的。 */
async function mirrorNotes(fetchImpl: typeof fetch, version: string, channel: 'android' | 'desktop'): Promise<string> {
  const [a, d] = await Promise.all([androidNotes(fetchImpl, version), desktopNotes(fetchImpl, version)]);
  return (channel === 'android' ? a || d : d || a);
}

/**
 * 镜像给出「有新版本」但两个镜像来源都没有说明时,最后问一次 GitHub release 正文(按 tag)。
 * 只在这时打 REST(60 次/小时);失败/限流/没有这一版段落 → 空串,更新页给「查看更新说明」链接。
 */
async function withGithubNotes<T extends AndroidReleaseVerdict | MirrorResult>(fetchImpl: typeof fetch, verdict: T): Promise<T> {
  if (verdict.kind !== 'available' || verdict.notes) return verdict;
  try {
    const res = await fetchWithTimeout(fetchImpl, githubReleaseByTagApi(verdict.version), { headers: { Accept: 'application/vnd.github+json' } }, timeouts.extras);
    if (!res.ok) return verdict;
    const body = String((await withTimeout(res.json(), timeouts.extras) as { body?: unknown } | null)?.body ?? '').trim();
    return notesCoverVersion(body, verdict.version) ? { ...verdict, notes: body } : verdict;
  } catch {
    return verdict;
  }
}

async function checkAndroidChannel(fetchImpl: typeof fetch, version: string, currentVersion: string): Promise<AndroidReleaseVerdict> {
  const cmp = compareVersions(version, currentVersion);
  if (cmp === null || cmp <= 0) return evaluateAndroidChannel({ version }, currentVersion);
  const [sha256, notes, size] = await Promise.all([
    mirrorText(fetchImpl, androidChannelShaUrl(version), timeouts.mirror)
      .then(text => parseAndroidChannelSha(text, version))
      .catch(() => null),
    mirrorNotes(fetchImpl, version, 'android'),
    mirrorSize(fetchImpl, androidChannelApkUrl(version)),
  ]);
  return withGithubNotes(fetchImpl, evaluateAndroidChannel({ version, sha256, notes, size }, currentVersion));
}

async function checkDesktopChannel(fetchImpl: typeof fetch, version: string, currentVersion: string): Promise<MirrorResult> {
  const first = evaluateMirror({ version }, currentVersion);
  if (first.kind !== 'incomplete') return first; // 已是最新(或当前版本号认不出):到此为止,不再多打一个请求
  const [sumsText, notes, size] = await Promise.all([
    mirrorText(fetchImpl, mirrorSumsUrl(version), timeouts.mirror),
    mirrorNotes(fetchImpl, version, 'desktop'),
    mirrorSize(fetchImpl, mirrorApkUrl(version)),
  ]);
  return withGithubNotes(fetchImpl, evaluateMirror({ version, sums: parseSha256Sums(sumsText), notes, size }, currentVersion));
}

async function checkGithub(fetchImpl: typeof fetch, currentVersion: string): Promise<AndroidReleaseVerdict> {
  const res = await fetchWithTimeout(fetchImpl, ANDROID_LATEST_RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } }, timeouts.github);
  if (!res.ok) {
    const rl = githubRateLimit(res.status, res.headers);
    throw rl.limited ? new CheckError(`GitHub ${res.status} rate-limited`, rl.resetAt) : new Error(`GitHub ${res.status}`);
  }
  return evaluateAndroidRelease(await withTimeout(res.json(), timeouts.github), currentVersion);
}

type Resolved = { verdict: AndroidReleaseVerdict; route?: UpdateRoute };

/**
 * 镜像优先,GitHub 兜底(规则见文件头)。返回值带上是哪个来源给出的结论(内部记账:下载先走它)。
 */
async function resolveUpdate(fetchImpl: typeof fetch, currentVersion: string): Promise<Resolved> {
  let mirror: MirrorResult | undefined;
  try {
    mirror = await checkMirror(fetchImpl, currentVersion);
  } catch (error) {
    console.warn('[android-update] mirror check failed, asking GitHub', (error as any)?.message || error);
  }
  if (mirror && mirror.kind !== 'incomplete') return { verdict: mirror, route: 'mirror' };
  try {
    const gh = await checkGithub(fetchImpl, currentVersion);
    if (!mirror || (gh.kind === 'available'
      && compareVersions(gh.version, mirror.version) !== -1)) return { verdict: gh, route: 'github' };
  } catch (error) {
    if (!mirror) throw error;
  }
  // 镜像已经知道有新版本、GitHub 这次没给出可装的包(限流/失败/还没挂 APK):告诉用户在同步,而不是「已是最新」。
  return { verdict: { kind: 'error', message: `新版本 v${mirror.version} 的安卓安装包正在同步到国内镜像,请几分钟后再试` } };
}

/** 点「软件更新」那一行。结果一定落到一个看得见的状态上(同桌面端 #341 的约定)。 */
export async function checkAndroidUpdate(
  currentVersion: string,
  opts: { fetchImpl?: typeof fetch; minVisibleMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<AndroidUpdateState> {
  // 已经在下载/已下载好:再点一次就是把弹窗叫回来,不重新检查、不打断下载。
  if (state.kind === 'downloading' || state.kind === 'ready' || state.kind === 'download-error' || state.kind === 'available') {
    dismissed = false;
    listeners.forEach(listener => listener());
    return state;
  }
  if (checkInFlight) return checkInFlight;
  checkInFlight = (async () => {
    publish({ kind: 'checking' });
    try {
      await prefs.hydrate().catch(() => undefined);
      const { verdict, route } = await atLeast(resolveUpdate(opts.fetchImpl ?? fetch, currentVersion), opts.minVisibleMs ?? 700, {
        now: () => Date.now(),
        sleep: opts.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))),
      });
      lastCheckedAt = Date.now();
      if (verdict.kind === 'available') dismissed = false;
      if (verdict.kind === 'available') {
        return publish({ kind: 'available', version: verdict.version, notes: verdict.notes, apk: verdict.apk, releaseUrl: verdict.releaseUrl, checkRoute: route, ...(verdict.publishedAt ? { publishedAt: verdict.publishedAt } : {}) });
      }
      return publish(verdict.kind === 'up-to-date' ? { ...verdict, route } : verdict);
    } catch (error: any) {
      lastCheckedAt = Date.now();
      return publish({ kind: 'error', message: error?.message || String(error), rateLimitResetAt: error?.rateLimitResetAt });
    } finally {
      checkInFlight = undefined;
    }
  })();
  return checkInFlight;
}

/**
 * 下载安装包。来源顺序见 androidDownloadRoutes()(首选 + 另一个自动兜底);下载成功的来源记为本机「上次成功来源」。
 * 失败后再调一次 = 停滞的从断点续传(同一次运行、同一来源);硬失败的已经在这一次里换过来源了。
 * 装之前一定校验 sha256:镜像来源对 SHA256SUMS,GitHub 来源对资产 digest(两边字节相同,同一个值)。
 * 没有期望值 / 算不出 / 不一致 → 不装。
 */
export async function downloadAndroidUpdate(opts: { startRoute?: UpdateRoute } = {}): Promise<void> {
  const rel = releaseOf(state);
  if (!rel || (!opts.startRoute && state.kind === 'downloading')) return;
  const gen = ++downloadGeneration;
  const { FileSystem, hashFile } = await deps();
  await prefs.hydrate().catch(() => undefined);
  if (gen !== downloadGeneration) return;
  const expectedSha = rel.apk.sha256;
  if (!expectedSha) {
    publish({ ...rel, kind: 'download-error', message: downloadErrorReason('no sha256') });
    return;
  }
  const dir = `${FileSystem.cacheDirectory}updates/`;
  const fileUri = `${dir}${apkCacheFileName(rel.version)}`;
  const order: [UpdateRoute, UpdateRoute] = opts.startRoute
    ? [opts.startRoute, otherRoute(opts.startRoute)]
    : androidDownloadRoutes();
  const sources = order
    .map(route => ({ route, url: apkUrlForAsset(route, rel.version, rel.apk) }))
    .filter((x): x is { route: UpdateRoute; url: string } => !!x.url);
  const key = `${rel.version}|${order[0]}`;
  if (opts.startRoute || sourceKey !== key) { sourceKey = key; sourceIndex = 0; }
  let progress: DownloadExtra = { route: sources[sourceIndex]?.route };

  const verify = async (): Promise<boolean> => {
    if (gen !== downloadGeneration) return false;
    publish({ ...rel, ...progress, kind: 'downloading', percent: 100, verifying: true });
    try {
      return (await hashFile(fileUri, rel.apk.size)) === expectedSha;
    } catch (error: any) {
      console.warn('[android-update] sha256 failed', error?.message || error);
      throw new Error('cannot verify: sha256 failed');
    }
  };

  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
  if (gen !== downloadGeneration) return;
  // 上次已经完整下好就直接装,不再下一遍 77MB —— 但要先过 sha256(大小对得上不代表内容对)。
  const resuming = !opts.startRoute && !!resumable && resumableVersion === rel.version;
  if (!resuming) {
    const existing = await FileSystem.getInfoAsync(fileUri).catch(() => undefined as any);
    if (gen !== downloadGeneration) return;
    if (existing?.exists && (!rel.apk.size || existing.size === rel.apk.size)) {
      let ok = false;
      try { ok = await verify(); } catch { ok = false; }
      if (gen !== downloadGeneration) return;
      if (ok) {
        publish({ ...rel, kind: 'ready', fileUri, installAttempted: false });
        return;
      }
    }
    if (existing?.exists) await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
    await cleanupOldApks(FileSystem, dir, apkCacheFileName(rel.version));
  }
  if (gen !== downloadGeneration) return;

  let firstError: string | undefined;
  const attempts: RouteAttempt[] = [];
  const fail = (raw: string, route: UpdateRoute) => {
    firstError ??= raw;
    if (route === 'mirror') mirrorFailedFor = rel.version;
    attempts.push({ route, reason: downloadErrorReason(raw) });
  };
  for (let i = sourceIndex; i < sources.length; i++) {
    if (gen !== downloadGeneration) return;
    sourceIndex = i;
    const { route, url } = sources[i];
    // 从第二个起 = 首选失败后静默切换(fallbackFrom 只留在状态里,弹窗不展示)。
    progress = { route, fallbackFrom: attempts.length ? attempts[attempts.length - 1] : undefined };
    const outcome = await downloadFrom(url, fileUri, rel, progress, gen);
    if (gen !== downloadGeneration || outcome.kind === 'aborted') return;
    if (outcome.kind === 'stalled') {
      // 停滞 ≠ 镜像不行(续传还走它),浏览器下载也仍给镜像地址。
      publish({ ...rel, kind: 'download-error', message: downloadErrorReason('stalled'), attempts: [...attempts, { route, reason: downloadErrorReason('stalled') }] });
      return;
    }
    if (outcome.kind === 'failed') {
      fail(outcome.message, route);
      continue;
    }
    let ok = false;
    try {
      ok = await verify();
    } catch (error: any) {
      if (gen !== downloadGeneration) return;
      // 算不出摘要是本机的问题,换来源再下 77 MB 也一样算不出:直接报错,不装。
      await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
      sourceIndex = 0;
      publish({ ...rel, kind: 'download-error', message: downloadErrorReason(error?.message || String(error)) });
      return;
    }
    if (gen !== downloadGeneration) return;
    if (ok) {
      sourceIndex = 0;
      await prefs.recordSuccess(route).catch(() => undefined);
      if (gen !== downloadGeneration) return;
      publish({ ...rel, kind: 'ready', fileUri, installAttempted: false, route });
      await installAndroidUpdate();
      return;
    }
    await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
    fail('sha256 mismatch', route);
  }
  if (gen !== downloadGeneration) return;
  sourceIndex = 0; // 下次重试从首选来源重新来
  publish({ ...rel, kind: 'download-error', message: downloadErrorReason(firstError), attempts });
}

/** #7001 — 下载中手动一键切换线路（国内镜像 ↔ GitHub）：中止旧下载、清半截临时文件并立即从新源重启。 */
export async function switchAndroidUpdateRoute(targetRoute?: UpdateRoute): Promise<void> {
  if (state.kind !== 'downloading' || state.verifying || !state.route) return;
  const rel = releaseOf(state);
  if (!rel) return;
  const nextRoute = targetRoute ?? alternateApkRoute(state.route, rel.version, rel.apk);
  if (!nextRoute || nextRoute === state.route || !apkUrlForAsset(nextRoute, rel.version, rel.apk)) return;

  const switchGen = ++downloadGeneration;
  preferredRoute = nextRoute;
  preferredRouteVersion = rel.version;
  const activeResumable = resumable;
  resumable = undefined;
  resumableUrl = undefined;
  resumableVersion = undefined;
  progressRef = undefined;

  publish({ ...rel, kind: 'downloading', route: nextRoute, percent: 0, written: 0, total: rel.apk.size, switchingRoute: true });

  const { FileSystem } = await deps();
  await activeResumable?.pauseAsync?.().catch(() => undefined);
  if (switchGen !== downloadGeneration) return;
  const fileUri = `${FileSystem.cacheDirectory}updates/${apkCacheFileName(rel.version)}`;
  await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
  if (switchGen !== downloadGeneration) return;
  await downloadAndroidUpdate({ startRoute: nextRoute });
}

type DownloadExtra = { route?: UpdateRoute; fallbackFrom?: RouteAttempt };

type DownloadOutcome = { kind: 'done' } | { kind: 'stalled' } | { kind: 'aborted' } | { kind: 'failed'; message: string };

/** 从一个地址下到 fileUri。停滞 → 保留断点;其他失败 → 丢掉断点、删掉半截文件(下一个来源从头下)。 */
async function downloadFrom(url: string, fileUri: string, rel: Release, extra: DownloadExtra, gen: number): Promise<DownloadOutcome> {
  const { FileSystem } = await deps();
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  let stalled = false;
  let localResumable: any;
  const armStall = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (gen !== downloadGeneration) return;
      stalled = true;
      void localResumable?.pauseAsync?.().catch(() => undefined);
    }, stallMs);
  };
  const dropPartial = async () => {
    if (gen !== downloadGeneration) return;
    if (resumable === localResumable) { resumable = undefined; resumableUrl = undefined; }
    await FileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
  };
  try {
    const startedAt = clockNow();
    const speedTracker = createSpeedTracker(clockNow);
    let lastPublishAt = startedAt;
    if (gen !== downloadGeneration) return { kind: 'aborted' };
    publish({ ...rel, ...extra, kind: 'downloading', percent: 0, written: 0, total: rel.apk.size, startedAt });
    const onProgress = (p: { totalBytesWritten: number; totalBytesExpectedToWrite: number }) => {
      if (gen !== downloadGeneration) return;
      armStall();
      const expected = p.totalBytesExpectedToWrite > 0 ? p.totalBytesExpectedToWrite : rel.apk.size;
      const percent = downloadPercent(p.totalBytesWritten, expected);
      const { bytesPerSec, slow } = speedTracker.push(p.totalBytesWritten);
      const now = clockNow();
      // 百分比变化或距上次刷新 >=500ms 时发布，保证限速场景下实时速度和 5s 慢速提示顺滑刷新。
      if (state.kind === 'downloading' && (state.percent !== percent || now - lastPublishAt >= 500 || (slow && !state.slow))) {
        lastPublishAt = now;
        publish({ ...rel, ...extra, kind: 'downloading', percent, written: p.totalBytesWritten, total: expected, startedAt, speedBps: bytesPerSec, slow });
      }
    };
    progressRef = onProgress;
    armStall();
    let result: { status?: number; uri?: string } | undefined;
    if (resumable && resumableVersion === rel.version && resumableUrl === url) {
      localResumable = resumable;
      result = await localResumable.resumeAsync();
    } else {
      const boundCb = (p: { totalBytesWritten: number; totalBytesExpectedToWrite: number }) => {
        if (gen !== downloadGeneration) return;
        progressRef?.(p);
      };
      localResumable = FileSystem.createDownloadResumable(url, fileUri, {}, boundCb);
      resumable = localResumable;
      resumableVersion = rel.version;
      resumableUrl = url;
      result = await localResumable.downloadAsync();
    }
    if (gen !== downloadGeneration) return { kind: 'aborted' };
    if (stalled || !result) return { kind: 'stalled' }; // pauseAsync 之后 download/resume 以 undefined 结束
    if (result.status && (result.status < 200 || result.status >= 300)) {
      await dropPartial();
      return { kind: 'failed', message: `HTTP ${result.status}` };
    }
    const info = await FileSystem.getInfoAsync(fileUri);
    if (gen !== downloadGeneration) return { kind: 'aborted' };
    if (!info.exists || (rel.apk.size && (info as any).size !== rel.apk.size)) {
      await dropPartial();
      return { kind: 'failed', message: 'size mismatch' };
    }
    if (resumable === localResumable) { resumable = undefined; resumableUrl = undefined; }
    return { kind: 'done' };
  } catch (error: any) {
    if (gen !== downloadGeneration) return { kind: 'aborted' };
    // 停滞时我们自己 pause 的:不管底层以 undefined 还是「Socket closed」结束,都当停滞(可续传)。
    if (stalled) return { kind: 'stalled' };
    await dropPartial();
    return { kind: 'failed', message: error?.message || String(error) };
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    if (gen === downloadGeneration) progressRef = undefined;
  }
}

async function cleanupOldApks(FileSystem: any, dir: string, keep: string) {
  try {
    const names: string[] = await FileSystem.readDirectoryAsync(dir);
    await Promise.all(names.filter(n => n.endsWith('.apk') && n !== keep)
      .map(n => FileSystem.deleteAsync(`${dir}${n}`, { idempotent: true }).catch(() => undefined)));
  } catch { /* 目录不存在等:无所谓 */ }
}

/**
 * 交给系统安装器。安装成功时本进程会被替换掉,这里的 await 不会回来;
 * 回来了 = 用户取消 / 被「未知来源」或 MIUI 安全守护拦下 → 弹窗改成带引导的「重新安装」。
 */
export async function installAndroidUpdate(): Promise<void> {
  if (state.kind !== 'ready') return;
  const current = state;
  try {
    const { FileSystem, IntentLauncher } = await deps();
    const contentUri = await FileSystem.getContentUriAsync(current.fileUri);
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      type: APK_MIME,
      flags: 1, // Intent.FLAG_GRANT_READ_URI_PERMISSION
    });
    publish({ ...current, installAttempted: true });
  } catch (error: any) {
    publish({ ...current, installAttempted: true });
    console.warn('[android-update] install intent failed', error?.message || error);
  }
}

/** 「设置 → 安装未知应用 → Agent Network」那一页。 */
export async function openUnknownSourcesSettings(): Promise<void> {
  const { IntentLauncher } = await deps();
  try {
    await IntentLauncher.startActivityAsync('android.settings.MANAGE_UNKNOWN_APP_SOURCES', { data: UNKNOWN_SOURCES_SETTINGS_DATA });
  } catch {
    // 个别 ROM 不认带 package 的形式:退回应用详情页。
    await IntentLauncher.startActivityAsync('android.settings.APPLICATION_DETAILS_SETTINGS', { data: UNKNOWN_SOURCES_SETTINGS_DATA }).catch(() => undefined);
  }
}

/**
 * 「在浏览器中下载」给哪个地址:默认镜像上**带版本号**的直链;app 已经知道镜像不行
 * (这次检查是 GitHub 回答的 / 这个版本在镜像上下载失败过 / 镜像没有这个安装包)才给 GitHub 的。
 * 没有版本信息时退回镜像 latest。
 */
export function androidBrowserApkUrl(): string {
  const rel = releaseOf(state);
  if (!rel) return MIRROR_LATEST_APK_URL;
  const chosenRoute: UpdateRoute | undefined =
    state.kind === 'downloading' && state.route
      ? state.route
      : preferredRouteVersion === rel.version ? preferredRoute : undefined;
  if (chosenRoute) {
    const chosenUrl = apkUrlForAsset(chosenRoute, rel.version, rel.apk);
    if (chosenUrl) return chosenUrl;
  }
  const mirrorFailing = rel.checkRoute === 'github' || mirrorFailedFor === rel.version;
  const mirrorUrl = mirrorFailing ? null : apkUrlForAsset('mirror', rel.version, rel.apk);
  return mirrorUrl ?? apkUrlForAsset('github', rel.version, rel.apk) ?? apkUrlFor('github', rel.version);
}

/** 「在浏览器中下载」:经 open-external 打开(地址里有下划线,不能当 Markdown 显示,会被吃成斜体)。 */
export async function openApkInBrowser(): Promise<void> {
  const { openURL } = await deps();
  await openURL(androidBrowserApkUrl());
}

/** web 验收夹具用(UpdatePromptFixtureScreen):直接摆出一个状态来截图。生产代码不调用。 */
export function __showAndroidUpdateForFixture(next: AndroidUpdateState, opts: { lastCheckedAt?: number } = {}) {
  lastCheckedAt = opts.lastCheckedAt;
  dismissed = false;
  publish(next);
}

/** 测试用:把模块状态复位。 */
export function __resetAndroidUpdaterForTest(
  injected?: Deps,
  opts: { stallMs?: number; timeouts?: Partial<typeof DEFAULT_TIMEOUTS>; routeStore?: RoutePrefsStore; now?: () => number } = {},
) {
  testDeps = injected;
  stallMs = opts.stallMs ?? 45_000;
  timeouts = { ...DEFAULT_TIMEOUTS, ...opts.timeouts };
  clockNow = opts.now ?? (() => Date.now());
  state = { kind: 'idle' };
  lastCheckedAt = undefined;
  checkInFlight = undefined;
  resumable = undefined;
  resumableVersion = undefined;
  resumableUrl = undefined;
  sourceIndex = 0;
  sourceKey = undefined;
  mirrorFailedFor = undefined;
  preferredRoute = undefined;
  preferredRouteVersion = undefined;
  downloadGeneration++;
  // 每个用例一个干净的内存 store(否则上一个用例记下的「上次成功来源」会改变下一个用例的来源顺序)。
  prefs = opts.routeStore ?? createRoutePrefsStore(memoryRouteStorage());
  dismissed = false;
}
