import { compareVersions } from './android-update-core';
import { downloadEta } from './download-eta';
import { stopLocalHub } from './local-hub';
import { atLeast, type DesktopMirrorUpdate, type DesktopUpdateSource, type DesktopUpdateState } from './update-check-state';
import { APP_VERSION } from './version';
export type { DesktopMirrorUpdate, DesktopUpdateState } from './update-check-state';

/** #6094 方案 B′：ModelScope 桌面镜像清单地址与短超时（只读比对，绝不替代 anet.sh 成为自动安装主源）。 */
export const DESKTOP_MIRROR_MANIFEST_URL =
  'https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/latest/latest.json';
export const DESKTOP_MIRROR_TIMEOUT_MS = 5_000;

export type DesktopPlatformFamily = 'macos' | 'windows' | 'linux' | 'unknown';

const MIRROR_PLATFORM_KEYS: Record<Exclude<DesktopPlatformFamily, 'unknown'>, readonly string[]> = {
  windows: ['windows-x86_64-nsis', 'windows-x86_64', 'windows-x86_64-msi'],
  macos: ['darwin-aarch64', 'darwin-aarch64-app', 'darwin-x86_64', 'darwin-x86_64-app'],
  linux: ['linux-x86_64', 'linux-x86_64-appimage', 'linux-x86_64-deb'],
};

export function detectDesktopPlatform(userAgent?: string, platform?: string): DesktopPlatformFamily {
  const nav = (globalThis as { navigator?: { userAgent?: string; platform?: string } }).navigator;
  const probe = `${platform ?? nav?.platform ?? ''} ${userAgent ?? nav?.userAgent ?? ''}`.toLowerCase();
  if (/mac|darwin/.test(probe)) return 'macos';
  if (/win/.test(probe)) return 'windows';
  if (/linux/.test(probe)) return 'linux';
  return 'unknown';
}

/** 严格白名单校验：仅放行 https://modelscope.cn 或其合法子域名安装包直链。 */
export function isTrustedModelScopeUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'modelscope.cn' || host.endsWith('.modelscope.cn');
  } catch {
    return false;
  }
}

/**
 * #6094 方案 B′ 纯解析函数：
 * 校验镜像 `latest.json` 版本严格高于 `currentVersion` 且严格高于主源本次检出的 `primaryVersion`（若有），
 * 同时校验当前桌面平台条目具备非空 `signature` 与可信 `https://modelscope.cn/...` 下载直链。
 * 任意异常/版本不高于主源/缺签名/非法域名一律返回 null，绝不报错打扰用户。
 */
export function parseMirrorDesktopUpdate(
  manifest: unknown,
  opts: { currentVersion: string; primaryVersion?: string | null; platform: DesktopPlatformFamily },
): DesktopMirrorUpdate | null {
  if (!manifest || typeof manifest !== 'object' || opts.platform === 'unknown') return null;
  const obj = manifest as {
    version?: unknown;
    notes?: unknown;
    pub_date?: unknown;
    platforms?: Record<string, { url?: unknown; signature?: unknown }>;
  };
  const rawVersion = typeof obj.version === 'string' ? obj.version.trim().replace(/^(?:desktop-)?v/i, '') : '';
  if (!rawVersion) return null;
  if (compareVersions(rawVersion, opts.currentVersion) !== 1) return null;
  if (opts.primaryVersion && compareVersions(rawVersion, opts.primaryVersion) !== 1) return null;

  const platforms = obj.platforms;
  if (!platforms || typeof platforms !== 'object') return null;
  const keys = MIRROR_PLATFORM_KEYS[opts.platform];
  for (const key of keys) {
    const entry = platforms[key];
    if (!entry || typeof entry !== 'object') continue;
    const sig = typeof entry.signature === 'string' ? entry.signature.trim() : '';
    if (!sig || !isTrustedModelScopeUrl(entry.url)) continue;
    const notes = typeof obj.notes === 'string' && obj.notes.trim() ? obj.notes.trim() : undefined;
    const publishedAt = desktopUpdatePublishedAt(obj);
    return {
      version: rawVersion,
      downloadUrl: entry.url.trim(),
      ...(notes ? { notes } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    };
  }
  return null;
}

async function probeMirrorDesktopUpdate(opts: {
  currentVersion: string;
  primaryVersion?: string | null;
  platform?: DesktopPlatformFamily;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<DesktopMirrorUpdate | null> {
  const fetchFn = opts.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
  if (!fetchFn) return null;
  const platform = opts.platform ?? detectDesktopPlatform();
  if (platform === 'unknown') return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
  const timeoutMs = Math.max(1, opts.timeoutMs ?? DESKTOP_MIRROR_TIMEOUT_MS);
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const req = fetchFn(DESKTOP_MIRROR_MANIFEST_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
    });
    const res = await Promise.race([
      req,
      new Promise<null>(resolve => {
        timer = setTimeout(() => {
          try { controller?.abort(); } catch { /* ignore */ }
          resolve(null);
        }, timeoutMs);
      }),
    ]);
    if (!res || !res.ok) return null;
    const json = await res.json().catch(() => null);
    return parseMirrorDesktopUpdate(json, {
      currentVersion: opts.currentVersion,
      primaryVersion: opts.primaryVersion,
      platform,
    });
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 这次更新包从哪个来源下(内部记录,不展示)。Tauri updater 按 tauri.conf.json 的 endpoints 顺序取清单(anet.sh → ModelScope),
 * 插件的 JS `check()` 不能改 endpoints,所以桌面端**不做**强制来源,只在内部记下实际来源:
 *   anet.sh 的 latest.json 平台地址指向 github.com/…/releases/download → github;
 *   ModelScope 的 latest.json 被 modelscope-mirror 改写成 modelscope.cn/…/desktop/<ver>/… → mirror。
 * 看的是**本机平台**用到的那些地址:全是同一主机才下结论,混着或认不出 → undefined(不猜)。
 */
/**
 * 桌面端这一版的发布日期（admin 2026-10-27：更新弹窗要有时间戳）。
 *
 * 来源是 Tauri 更新对象的 `rawJson` —— 它就是镜像那份 `latest.json` 的全文
 * （`desktop-update-manifest-normalize.test.ts` 里已经在断言它带 `pub_date`），
 * 所以**不需要额外请求**，和 `desktopUpdateSource` 读 `platforms` 同一个对象。
 * 取不到/解析不了就返回 undefined：宁可不显示，也不要显示一个假日期。
 */
export function desktopUpdatePublishedAt(rawJson: unknown): string | undefined {
  const raw = (rawJson as { pub_date?: unknown } | null | undefined)?.pub_date;
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  return Number.isNaN(Date.parse(raw)) ? undefined : raw.trim();
}

export function desktopUpdateSource(rawJson: unknown): DesktopUpdateSource | undefined {
  const platforms = (rawJson as { platforms?: unknown } | null | undefined)?.platforms;
  if (!platforms || typeof platforms !== 'object') return undefined;
  const hosts = new Set<DesktopUpdateSource | 'other'>();
  for (const entry of Object.values(platforms as Record<string, { url?: unknown }>)) {
    const url = typeof entry?.url === 'string' ? entry.url : '';
    let host = '';
    try { host = new URL(url).hostname.toLowerCase(); } catch { hosts.add('other'); continue; }
    if (host === 'modelscope.cn' || host.endsWith('.modelscope.cn')) hosts.add('mirror');
    else if (host === 'github.com' || host.endsWith('.github.com') || host === 'objects.githubusercontent.com') hosts.add('github');
    else hosts.add('other');
  }
  if (hosts.size !== 1) return undefined;
  const [only] = [...hosts];
  return only === 'other' ? undefined : only;
}

/**
 * 更新提示只展示**本次**新版本那一段(Vincent 2026-09-06 截图:发布说明是累计的,8 个版本全铺在
 * 弹窗里、没滚动、按钮被顶出窗口)。发布说明的形状由 release-desktop-auto-update.yml 固定:
 * 一行前言 + 若干段 `What's new in X.Y.Z:` + 结尾一句。这里取第一段;没有这种标题就退回整段。
 */
export function latestReleaseNotes(body: string | null | undefined): string {
  const text = (body ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';
  const headings = [...text.matchAll(/^What's new in [^\n]+:\s*$/gm)];
  if (headings.length === 0) return text;
  const start = headings[0].index ?? 0;
  const end = headings.length > 1 ? (headings[1].index ?? text.length) : text.length;
  let section = text.slice(start, end).trim();
  // 只有一段时,结尾的「Existing installations can update in place…」那句属于全文尾注,不是本版内容。
  section = section.replace(/\n+Existing installations[^\n]*$/i, '').trim();
  return section;
}


let state: DesktopUpdateState = { kind: 'idle' };
let pendingUpdate: any;
let lastCheckedAt: number | undefined;
let checkInFlight: Promise<DesktopUpdateState> | undefined;
// 当前这份结果是不是用户手动点出来的(设置窗的弹窗只认这种,见 update-prompt-model desktopPromptMode)。
// 手动点击撞上正在跑的自动检查时,那次检查也算手动 —— 用户点了,结果就该看得见。
let fromManualCheck = false;
let dismissed = false;
let dismissedVersion: string | undefined;
const listeners = new Set<() => void>();

const notify = () => {
  listeners.forEach(listener => listener());
};

const publish = (next: DesktopUpdateState) => {
  state = next;
  notify();
  return next;
};

export const desktopUpdateSnapshot = () => state;
/** 上一次检查**结束**的时间(成功或失败都算);设置页用它显示「刚刚检查 / N 分钟前检查」。 */
export const desktopUpdateLastCheckedAt = () => lastCheckedAt;
export const desktopUpdateFromManualCheck = () => fromManualCheck;
export const desktopUpdatePromptDismissed = () => dismissed;
export const subscribeDesktopUpdates = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** 关掉本次更新弹窗(暂不更新)。下载/安装进行中不许关，避免误中断更新。 */
export function dismissDesktopUpdatePrompt(): void {
  if (state.kind === 'downloading') return;
  if (state.kind === 'available') dismissedVersion = state.version;
  else if (state.kind === 'up-to-date' && state.mirrorUpdate) dismissedVersion = state.mirrorUpdate.version;
  if (dismissed) return;
  dismissed = true;
  notify();
}

type UpdateCheck = (options: { timeout: number }) => Promise<any>;

export type CheckDesktopUpdateOptions = {
  manual?: boolean;
  minVisibleMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** 测试/运行时可注入当前版本号与镜像探测依赖，未注入 checkOverride 时默认在线探测 ModelScope 镜像。 */
  currentVersion?: string;
  mirrorFetch?: typeof fetch;
  mirrorPlatform?: DesktopPlatformFamily;
  mirrorTimeoutMs?: number;
};

/**
 * `manual: true` = 用户点的:「检查中…」至少可见 700ms,结果一定落到一个看得见的状态上。
 * 启动时的自动检查不传,没有新版本时安静地结束(设置页那一行不会自己跳变提醒)。
 */
export async function checkDesktopUpdate(
  checkOverride?: UpdateCheck,
  opts: CheckDesktopUpdateOptions = {},
): Promise<DesktopUpdateState> {
  if (!(globalThis as any).__TAURI_INTERNALS__) return publish({ kind: 'unsupported' });
  if (state.kind === 'downloading') {
    if (opts.manual) {
      fromManualCheck = true;
      dismissed = false;
      dismissedVersion = undefined;
      notify();
    }
    return state;
  }
  if (checkInFlight) {
    if (opts.manual) {
      fromManualCheck = true;
      dismissed = false;
      dismissedVersion = undefined;
      notify();
    }
    return checkInFlight;
  }
  fromManualCheck = !!opts.manual;
  if (opts.manual) {
    dismissed = false;
    dismissedVersion = undefined;
  }
  checkInFlight = (async () => {
    publish({ kind: 'checking' });
    pendingUpdate = undefined;
    try {
      const check = checkOverride || (await import('@tauri-apps/plugin-updater')).check;
      const found = check({ timeout: 20_000 });
      pendingUpdate = opts.manual
        ? await atLeast(found, opts.minVisibleMs ?? 700, {
          now: () => Date.now(),
          sleep: opts.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))),
        })
        : await found;
      const shouldProbeMirror = !checkOverride || !!opts.mirrorFetch;
      const currentVersion =
        (typeof pendingUpdate?.currentVersion === 'string' && pendingUpdate.currentVersion.trim())
        || opts.currentVersion
        || APP_VERSION;
      const primarySource = pendingUpdate ? desktopUpdateSource(pendingUpdate.rawJson) : undefined;
      const mirrorUpdate = shouldProbeMirror && primarySource !== 'mirror'
        ? await probeMirrorDesktopUpdate({
            currentVersion,
            primaryVersion: pendingUpdate ? String(pendingUpdate.version ?? '') : null,
            platform: opts.mirrorPlatform,
            fetchImpl: opts.mirrorFetch,
            timeoutMs: opts.mirrorTimeoutMs,
          })
        : null;
      lastCheckedAt = Date.now();
      if (!pendingUpdate) {
        if (mirrorUpdate) {
          if (fromManualCheck || (dismissed && mirrorUpdate.version !== dismissedVersion)) {
            dismissed = false;
            dismissedVersion = undefined;
          }
          return publish({ kind: 'up-to-date', mirrorUpdate });
        }
        return publish({ kind: 'up-to-date' });
      }
      if (fromManualCheck || (dismissed && pendingUpdate.version !== dismissedVersion)) {
        dismissed = false;
        dismissedVersion = undefined;
      }
      return publish({
        kind: 'available',
        version: pendingUpdate.version,
        notes: pendingUpdate.body || '此版本包含功能改进和问题修复。',
        currentVersion: typeof pendingUpdate.currentVersion === 'string' ? pendingUpdate.currentVersion : undefined,
        source: primarySource,
        publishedAt: desktopUpdatePublishedAt(pendingUpdate.rawJson),
        ...(mirrorUpdate ? { mirrorUpdate } : {}),
      });
    } catch (error: any) {
      lastCheckedAt = Date.now();
      return publish({ kind: 'error', message: error?.message || String(error) });
    } finally {
      checkInFlight = undefined;
    }
  })();
  return checkInFlight;
}

export async function installDesktopUpdate(): Promise<void> {
  if (!pendingUpdate) throw new Error('没有待安装的更新');
  dismissed = false;
  dismissedVersion = undefined;
  const version = pendingUpdate.version as string;
  const from = state.kind === 'available' ? { currentVersion: state.currentVersion, source: state.source } : {};
  let downloaded = 0;
  let total: number | undefined;
  let startedAt = 0;
  try {
    await pendingUpdate.downloadAndInstall((event: any) => {
      if (event.event === 'Started') { total = event.data.contentLength || undefined; startedAt = Date.now(); }
      if (event.event === 'Progress') downloaded += event.data.chunkLength || 0;
      publish({
        kind: 'downloading',
        version,
        ...from,
        percent: total ? Math.min(100, Math.round(downloaded * 100 / total)) : undefined,
        downloaded,
        total,
        ...(() => {
          const eta = downloadEta(downloaded, total, startedAt ? Date.now() - startedAt : 0);
          return { etaSeconds: eta.etaSeconds, speedBps: eta.speedBps };
        })(),
      });
    });
    // app#246:重启前先停掉本 app 托管的本地 Hub,否则旧版 sidecar 会以孤儿身份继续占着端口和
    // ownership lock,新版 app 起来只看到「version mismatch」。停不掉也不阻塞更新(接管逻辑兜底)。
    await stopLocalHub().catch(() => undefined);
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
  } catch (error: any) {
    publish({ kind: 'error', message: error?.message || String(error) });
    throw error;
  }
}

/** web 验收夹具用(UpdatePromptFixtureScreen):直接摆出一个状态来截图。生产代码不调用。 */
export function __showDesktopUpdateForFixture(next: DesktopUpdateState) {
  dismissed = false;
  dismissedVersion = undefined;
  publish(next);
}

/** 测试用:把模块状态复位。 */
export function __resetDesktopUpdaterForTest() {
  state = { kind: 'idle' };
  pendingUpdate = undefined;
  lastCheckedAt = undefined;
  checkInFlight = undefined;
  fromManualCheck = false;
  dismissed = false;
  dismissedVersion = undefined;
  notify();
}
