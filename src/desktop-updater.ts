import { compareVersions } from './android-update-core';
import { downloadEta } from './download-eta';
import { stopLocalHub } from './local-hub';
import { atLeast, type DesktopMirrorUpdate, type DesktopUpdateSource, type DesktopUpdateState } from './update-check-state';
import { createSpeedTracker, otherRoute, routeOrder, type RoutePrefsStore, type UpdateRoute } from './update-route';
import { routePrefs } from './update-route-prefs';
import { APP_VERSION } from './version';
export type { DesktopMirrorUpdate, DesktopUpdateState } from './update-check-state';

export const DESKTOP_PRIMARY_MANIFEST_URL = 'https://anet.sh/desktop/update/latest.json';
/** #6094 / #6737：ModelScope 桌面镜像清单地址与短超时。 */
export const DESKTOP_MIRROR_MANIFEST_URL =
  'https://modelscope.cn/datasets/SmartFlowAI/agent-network-releases/resolve/master/desktop/latest/latest.json';
export const DESKTOP_MIRROR_TIMEOUT_MS = 5_000;
const DESKTOP_ROUTE_CHECK_TIMEOUT_MS = 15_000;
const DESKTOP_MIRROR_ROUTE_TIMEOUT_MS = 8_000;

export type DesktopPlatformFamily = 'macos' | 'windows' | 'linux' | 'unknown';

export interface DesktopRouteUpdateHandle {
  version: string;
  currentVersion?: string;
  body?: string | null;
  rawJson?: unknown;
  source?: DesktopUpdateSource;
  downloadAndInstall: (onEvent?: (event: any) => void) => Promise<void>;
  cancel?: () => Promise<void> | void;
  release?: () => void;
}

export type DesktopRouteCheckFn = (route: UpdateRoute, timeoutMs: number) => Promise<DesktopRouteUpdateHandle | null>;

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
 * 解析 ModelScope 镜像 `latest.json`：
 * - 永远要求版本严格高于 `currentVersion`，且当前平台具备非空 `signature` 与可信 `https://modelscope.cn/...` 直链；
 * - 默认（`allowEqualToPrimary` 为 false，兼容 #6094）要求严格高于 `primaryVersion`；
 * - 开启 `allowEqualToPrimary: true`（#6737 错误态兜底）时允许 `>= primaryVersion`。
 */
export function parseMirrorDesktopUpdate(
  manifest: unknown,
  opts: {
    currentVersion: string;
    primaryVersion?: string | null;
    platform: DesktopPlatformFamily;
    allowEqualToPrimary?: boolean;
  },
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
  if (opts.primaryVersion) {
    const cmp = compareVersions(rawVersion, opts.primaryVersion);
    if (cmp === null || (opts.allowEqualToPrimary ? cmp < 0 : cmp !== 1)) return null;
  }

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

/**
 * #6737 双源决策（兼顾新鲜度与可达性）：
 * - 版本严格更新的一方直接胜出（刚发版镜像滞后时不降级；anet.sh 回落旧版时直接取更新的镜像）；
 * - 两源同为最新版时，按 `routeOrder(lastGood, 'mirror')` 选首选与无缝切源备份。
 */
export function selectDesktopRoutePlan(input: {
  github: DesktopRouteUpdateHandle | null;
  mirror: DesktopRouteUpdateHandle | null;
  lastGood: UpdateRoute | null;
}): { primary: DesktopRouteUpdateHandle | null; backup: DesktopRouteUpdateHandle | null } {
  const { github, mirror, lastGood } = input;
  if (github && mirror) {
    const cmp = compareVersions(mirror.version, github.version);
    if (cmp !== null && cmp > 0) return { primary: mirror, backup: null };
    if (cmp !== null && cmp < 0) return { primary: github, backup: null };
    const [first] = routeOrder(lastGood, 'mirror');
    return first === 'github'
      ? { primary: github, backup: mirror }
      : { primary: mirror, backup: github };
  }
  if (github) return { primary: github, backup: null };
  if (mirror) return { primary: mirror, backup: null };
  return { primary: null, backup: null };
}

async function probeMirrorDesktopUpdate(opts: {
  currentVersion: string;
  primaryVersion?: string | null;
  allowEqualToPrimary?: boolean;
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
      allowEqualToPrimary: opts.allowEqualToPrimary,
      platform,
    });
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

type RustRouteUpdateMetadata = {
  handle: string;
  currentVersion: string;
  version: string;
  body?: string | null;
  rawJson?: unknown;
};

type RustRouteCheckResult =
  | { status: 'up_to_date' }
  | ({ status: 'available' } & RustRouteUpdateMetadata);

type RustRouteDownloadEvent = {
  handle: string;
  event: 'Started' | 'Progress' | 'Finished';
  contentLength?: number;
  chunkLength?: number;
};

async function checkDesktopRouteViaRust(route: UpdateRoute, timeoutMs: number): Promise<DesktopRouteUpdateHandle | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  const res = await invoke<RustRouteCheckResult | null | undefined>('check_desktop_update_route', {
    route,
    timeoutMs,
  });
  if (!res || typeof res !== 'object' || (res.status !== 'up_to_date' && res.status !== 'available')) {
    throw new Error('route_updater_unavailable');
  }
  if (res.status === 'up_to_date') return null;
  const meta = res;
  return {
    version: meta.version,
    currentVersion: meta.currentVersion,
    body: meta.body,
    rawJson: meta.rawJson,
    source: desktopUpdateSource(meta.rawJson) ?? route,
    downloadAndInstall: async onEvent => {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen<RustRouteDownloadEvent>('desktop-updater-progress', ({ payload }) => {
        if (payload.handle !== meta.handle) return;
        if (payload.event === 'Started') onEvent?.({ event: 'Started', data: { contentLength: payload.contentLength } });
        else if (payload.event === 'Progress') onEvent?.({ event: 'Progress', data: { chunkLength: payload.chunkLength } });
        else onEvent?.({ event: 'Finished' });
      });
      try {
        await invoke('download_and_install_desktop_update_handle', { handle: meta.handle });
      } finally {
        unlisten();
      }
    },
    cancel: async () => {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('cancel_desktop_update_download', { handle: meta.handle }).catch(() => undefined);
    },
    release: () => {
      void invoke('release_desktop_update_handle', { handle: meta.handle }).catch(() => undefined);
    },
  };
}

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

export function latestReleaseNotes(body: string | null | undefined): string {
  const text = (body ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return '';
  const headings = [...text.matchAll(/^What's new in [^\n]+:\s*$/gm)];
  if (headings.length === 0) return text;
  const start = headings[0].index ?? 0;
  const end = headings.length > 1 ? (headings[1].index ?? text.length) : text.length;
  let section = text.slice(start, end).trim();
  section = section.replace(/\n+Existing installations[^\n]*$/i, '').trim();
  return section;
}

let state: DesktopUpdateState = { kind: 'idle' };
let pendingUpdate: DesktopRouteUpdateHandle | undefined;
let backupUpdate: DesktopRouteUpdateHandle | undefined;
let fallbackMirrorUpdate: DesktopMirrorUpdate | undefined;
let activeRouteChecker: DesktopRouteCheckFn | undefined;
let activePlatform: DesktopPlatformFamily | undefined;
let activeCurrentVersion: string | undefined;
let downloadGeneration = 0;
let activeDownloadHandle: DesktopRouteUpdateHandle | undefined;
let activeDownloadRoute: UpdateRoute | undefined;
let activeInstallOpts: InstallDesktopUpdateOptions = {};
let clockNow: () => number = () => Date.now();
let lastCheckedAt: number | undefined;
let checkInFlight: Promise<DesktopUpdateState> | undefined;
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

function clearStagedUpdates() {
  pendingUpdate?.release?.();
  backupUpdate?.release?.();
  pendingUpdate = undefined;
  backupUpdate = undefined;
  fallbackMirrorUpdate = undefined;
}

export const desktopUpdateSnapshot = () => state;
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
  else if (state.kind === 'error' && state.mirrorUpdate) dismissedVersion = state.mirrorUpdate.version;
  if (dismissed) return;
  dismissed = true;
  notify();
}

type UpdateCheck = (options: { timeout: number }) => Promise<any>;

export type CheckDesktopUpdateOptions = {
  manual?: boolean;
  minVisibleMs?: number;
  sleep?: (ms: number) => Promise<void>;
  currentVersion?: string;
  mirrorFetch?: typeof fetch;
  mirrorPlatform?: DesktopPlatformFamily;
  mirrorTimeoutMs?: number;
  /** #6737：按源检查函数与 routePrefs 注入点（默认走 Rust updater_builder + 全局 routePrefs）。 */
  checkRoute?: DesktopRouteCheckFn;
  routePrefs?: RoutePrefsStore;
};

export type InstallDesktopUpdateOptions = {
  checkRoute?: DesktopRouteCheckFn;
  routePrefs?: RoutePrefsStore;
  mirrorFetch?: typeof fetch;
  mirrorPlatform?: DesktopPlatformFamily;
  stopLocalHub?: () => Promise<unknown>;
  relaunch?: () => Promise<void>;
};

function extractMirrorFallbackFromHandle(
  handle: DesktopRouteUpdateHandle | null | undefined,
  currentVersion: string,
  targetVersion: string,
  platform: DesktopPlatformFamily,
): DesktopMirrorUpdate | undefined {
  if (!handle?.rawJson) return undefined;
  return parseMirrorDesktopUpdate(handle.rawJson, {
    currentVersion,
    primaryVersion: targetVersion,
    platform,
    allowEqualToPrimary: true,
  }) ?? undefined;
}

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
    clearStagedUpdates();
    const prefs = opts.routePrefs ?? routePrefs;
    const platform = opts.mirrorPlatform ?? detectDesktopPlatform();
    activePlatform = platform;
    activeRouteChecker = opts.checkRoute ?? (!checkOverride ? checkDesktopRouteViaRust : undefined);

    const computeCheck = async (): Promise<DesktopUpdateState> => {
      // Legacy / injected single-check path (preserves all existing unit test seams)
      if (checkOverride && !opts.checkRoute) {
        const found = await checkOverride({ timeout: 20_000 });
        pendingUpdate = found ?? undefined;
        const currentVersion =
          (typeof pendingUpdate?.currentVersion === 'string' && pendingUpdate.currentVersion.trim())
          || opts.currentVersion
          || APP_VERSION;
        activeCurrentVersion = currentVersion;
        const primarySource = pendingUpdate ? (pendingUpdate.source ?? desktopUpdateSource(pendingUpdate.rawJson)) : undefined;
        const rawMirror = opts.mirrorFetch && primarySource !== 'mirror'
          ? await probeMirrorDesktopUpdate({
              currentVersion,
              primaryVersion: pendingUpdate ? String(pendingUpdate.version ?? '') : null,
              allowEqualToPrimary: true,
              platform,
              fetchImpl: opts.mirrorFetch,
              timeoutMs: opts.mirrorTimeoutMs,
            })
          : null;
        if (rawMirror) fallbackMirrorUpdate = rawMirror;
        const newerMirror = rawMirror && (!pendingUpdate || compareVersions(rawMirror.version, pendingUpdate.version) === 1)
          ? rawMirror
          : undefined;
        if (!pendingUpdate) {
          return newerMirror ? { kind: 'up-to-date', mirrorUpdate: newerMirror } : { kind: 'up-to-date' };
        }
        return {
          kind: 'available',
          version: pendingUpdate.version,
          notes: pendingUpdate.body || '此版本包含功能改进和问题修复。',
          currentVersion: typeof pendingUpdate.currentVersion === 'string' ? pendingUpdate.currentVersion : undefined,
          source: primarySource,
          publishedAt: desktopUpdatePublishedAt(pendingUpdate.rawJson),
          ...(newerMirror ? { mirrorUpdate: newerMirror } : {}),
        };
      }

      // #6737 Dual-source route check: concurrently query anet.sh ("github") and ModelScope ("mirror").
      await prefs.hydrate().catch(() => undefined);
      const lastGood = prefs.snapshot().lastGood;
      const routeChecker = opts.checkRoute ?? checkDesktopRouteViaRust;
      const [ghRes, mirrorRes] = await Promise.allSettled([
        routeChecker('github', DESKTOP_ROUTE_CHECK_TIMEOUT_MS),
        routeChecker('mirror', opts.mirrorTimeoutMs ?? DESKTOP_MIRROR_ROUTE_TIMEOUT_MS),
      ]);

      const ghUpdate = ghRes.status === 'fulfilled' ? ghRes.value : null;
      const mirrorUpdateHandle = mirrorRes.status === 'fulfilled' ? mirrorRes.value : null;

      if (ghRes.status === 'rejected' && mirrorRes.status === 'rejected') {
        // Fallback to standard plugin-updater check only if custom Rust commands are unavailable.
        if (!opts.checkRoute) {
          const { check } = await import('@tauri-apps/plugin-updater');
          const fallback = await check({ timeout: 20_000 });
          pendingUpdate = fallback ? (fallback as DesktopRouteUpdateHandle) : undefined;
        } else {
          throw ghRes.reason ?? mirrorRes.reason;
        }
      } else {
        const plan = selectDesktopRoutePlan({ github: ghUpdate, mirror: mirrorUpdateHandle, lastGood });
        if (ghUpdate && ghUpdate !== plan.primary && ghUpdate !== plan.backup) ghUpdate.release?.();
        if (mirrorUpdateHandle && mirrorUpdateHandle !== plan.primary && mirrorUpdateHandle !== plan.backup) {
          mirrorUpdateHandle.release?.();
        }
        pendingUpdate = plan.primary ?? undefined;
        backupUpdate = plan.backup ?? undefined;
      }

      const currentVersion =
        (typeof pendingUpdate?.currentVersion === 'string' && pendingUpdate.currentVersion.trim())
        || opts.currentVersion
        || APP_VERSION;
      activeCurrentVersion = currentVersion;

      const primarySource = pendingUpdate ? (pendingUpdate.source ?? desktopUpdateSource(pendingUpdate.rawJson)) : undefined;
      const mirrorHandleForFallback =
        (pendingUpdate && (pendingUpdate.source === 'mirror' || desktopUpdateSource(pendingUpdate.rawJson) === 'mirror') ? pendingUpdate : null)
        ?? (backupUpdate && (backupUpdate.source === 'mirror' || desktopUpdateSource(backupUpdate.rawJson) === 'mirror') ? backupUpdate : null);

      if (pendingUpdate) {
        fallbackMirrorUpdate = extractMirrorFallbackFromHandle(mirrorHandleForFallback, currentVersion, pendingUpdate.version, platform);
      }
      if (!fallbackMirrorUpdate && (!opts.checkRoute || opts.mirrorFetch)) {
        const probed = await probeMirrorDesktopUpdate({
          currentVersion,
          primaryVersion: pendingUpdate ? String(pendingUpdate.version ?? '') : null,
          allowEqualToPrimary: true,
          platform,
          fetchImpl: opts.mirrorFetch,
          timeoutMs: opts.mirrorTimeoutMs,
        });
        if (probed) fallbackMirrorUpdate = probed;
      }

      const newerMirror = fallbackMirrorUpdate
        && (!pendingUpdate || compareVersions(fallbackMirrorUpdate.version, pendingUpdate.version) === 1)
        ? fallbackMirrorUpdate
        : undefined;

      if (!pendingUpdate) {
        return newerMirror ? { kind: 'up-to-date', mirrorUpdate: newerMirror } : { kind: 'up-to-date' };
      }

      return {
        kind: 'available',
        version: pendingUpdate.version,
        notes: pendingUpdate.body || '此版本包含功能改进和问题修复。',
        currentVersion: typeof pendingUpdate.currentVersion === 'string' ? pendingUpdate.currentVersion : undefined,
        source: primarySource,
        publishedAt: desktopUpdatePublishedAt(pendingUpdate.rawJson),
        ...(newerMirror ? { mirrorUpdate: newerMirror } : {}),
      };
    };

    try {
      const next = opts.manual
        ? await atLeast(computeCheck(), opts.minVisibleMs ?? 700, {
          now: () => Date.now(),
          sleep: opts.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))),
        })
        : await computeCheck();
      lastCheckedAt = Date.now();
      const targetVersion = next.kind === 'available'
        ? next.version
        : next.kind === 'up-to-date'
          ? next.mirrorUpdate?.version
          : undefined;
      if (targetVersion && (fromManualCheck || (dismissed && targetVersion !== dismissedVersion))) {
        dismissed = false;
        dismissedVersion = undefined;
      }
      checkInFlight = undefined;
      return publish(next);
    } catch (error: any) {
      lastCheckedAt = Date.now();
      checkInFlight = undefined;
      return publish({ kind: 'error', message: error?.message || String(error) });
    } finally {
      checkInFlight = undefined;
    }
  })();
  return checkInFlight;
}

function canSwitchDesktopRoute(route: UpdateRoute | undefined, version: string): boolean {
  if (!route) return false;
  const backupCmp = backupUpdate ? compareVersions(backupUpdate.version, version) : null;
  if (backupUpdate && backupCmp !== null && backupCmp >= 0) return true;
  return !!activeRouteChecker;
}

async function runDownloadWithProgress(
  handle: DesktopRouteUpdateHandle,
  meta: { version: string; currentVersion?: string; source?: DesktopUpdateSource; canSwitchRoute?: boolean },
  gen: number,
): Promise<void> {
  let downloaded = 0;
  let total: number | undefined;
  let startedAt = 0;
  let lastPublishAt = 0;
  let lastPercent: number | undefined;
  let lastSlow = false;
  const speedTracker = createSpeedTracker(clockNow);
  activeDownloadHandle = handle;
  activeDownloadRoute = meta.source;
  try {
    await handle.downloadAndInstall((event: any) => {
      if (gen !== downloadGeneration) return;
      const now = clockNow();
      if (event.event === 'Started') {
        total = event.data?.contentLength || undefined;
        startedAt = now;
        lastPublishAt = now;
        speedTracker.push(0);
        publish({
          kind: 'downloading',
          version: meta.version,
          currentVersion: meta.currentVersion,
          source: meta.source,
          percent: 0,
          downloaded: 0,
          total,
          canSwitchRoute: meta.canSwitchRoute,
        });
        return;
      }
      if (event.event === 'Finished') {
        publish({
          kind: 'downloading',
          version: meta.version,
          currentVersion: meta.currentVersion,
          source: meta.source,
          percent: 100,
          downloaded: total ?? downloaded,
          total,
          installing: true,
          canSwitchRoute: false,
        });
        return;
      }
      if (event.event === 'Progress') downloaded += event.data?.chunkLength || 0;
      const percent = total ? Math.min(100, Math.round(downloaded * 100 / total)) : undefined;
      const tracked = speedTracker.push(downloaded);
      const eta = downloadEta(downloaded, total, startedAt ? now - startedAt : 0);
      const speedBps = tracked.bytesPerSec ?? eta.speedBps;
      if (percent !== lastPercent || now - lastPublishAt >= 500 || (tracked.slow && !lastSlow)) {
        lastPublishAt = now;
        lastPercent = percent;
        lastSlow = tracked.slow;
        publish({
          kind: 'downloading',
          version: meta.version,
          currentVersion: meta.currentVersion,
          source: meta.source,
          percent,
          downloaded,
          total,
          etaSeconds: eta.etaSeconds,
          speedBps,
          slow: tracked.slow,
          canSwitchRoute: meta.canSwitchRoute,
        });
      }
    });
  } finally {
    if (activeDownloadHandle === handle) activeDownloadHandle = undefined;
  }
}

async function finishDesktopInstall(usedRoute: UpdateRoute | undefined, opts: InstallDesktopUpdateOptions, gen: number): Promise<void> {
  if (gen !== downloadGeneration) return;
  backupUpdate?.release?.();
  backupUpdate = undefined;
  const prefs = opts.routePrefs ?? routePrefs;
  if (usedRoute) await prefs.recordSuccess(usedRoute).catch(() => undefined);
  if (gen !== downloadGeneration) return;
  // app#246:重启前先停掉本 app 托管的本地 Hub,否则旧版 sidecar 会以孤儿身份继续占着端口和
  // ownership lock,新版 app 起来只看到「version mismatch」。停不掉也不阻塞更新(接管逻辑兜底)。
  if (opts.stopLocalHub) await opts.stopLocalHub().catch(() => undefined);
  else await stopLocalHub().catch(() => undefined);
  if (gen !== downloadGeneration) return;
  if (opts.relaunch) {
    await opts.relaunch();
  } else {
    const { relaunch } = await import('@tauri-apps/plugin-process');
    await relaunch();
  }
}

export async function installDesktopUpdate(opts: InstallDesktopUpdateOptions = {}): Promise<void> {
  if (!pendingUpdate) throw new Error('没有待安装的更新');
  const gen = ++downloadGeneration;
  activeInstallOpts = opts;
  dismissed = false;
  dismissedVersion = undefined;
  const primary = pendingUpdate;
  const version = primary.version;
  const currentVersion = state.kind === 'available'
    ? (state.currentVersion ?? primary.currentVersion ?? activeCurrentVersion ?? APP_VERSION)
    : (primary.currentVersion ?? activeCurrentVersion ?? APP_VERSION);
  const primaryRoute: UpdateRoute | undefined =
    (state.kind === 'available' ? state.source : undefined) ?? primary.source ?? desktopUpdateSource(primary.rawJson);
  const routeChecker = opts.checkRoute ?? activeRouteChecker;
  const platform = opts.mirrorPlatform ?? activePlatform ?? detectDesktopPlatform();

  let usedRoute: UpdateRoute | undefined = primaryRoute;
  let lastError: unknown;

  try {
    await runDownloadWithProgress(
      primary,
      { version, currentVersion, source: primaryRoute, canSwitchRoute: canSwitchDesktopRoute(primaryRoute, version) },
      gen,
    );
    if (gen !== downloadGeneration) return;
  } catch (primaryErr) {
    if (gen !== downloadGeneration) return;
    lastError = primaryErr;
    const fallbackRoute: UpdateRoute = primaryRoute ? otherRoute(primaryRoute) : 'mirror';
    let candidate: DesktopRouteUpdateHandle | null = null;
    const backupCmp = backupUpdate ? compareVersions(backupUpdate.version, version) : null;
    if (backupUpdate && backupCmp !== null && backupCmp >= 0) {
      candidate = backupUpdate;
      backupUpdate = undefined;
    } else if (routeChecker) {
      const fresh = await routeChecker(fallbackRoute, DESKTOP_MIRROR_ROUTE_TIMEOUT_MS).catch(() => null);
      if (gen !== downloadGeneration) { fresh?.release?.(); return; }
      const freshCmp = fresh ? compareVersions(fresh.version, version) : null;
      if (fresh && freshCmp !== null && freshCmp >= 0) {
        candidate = fresh;
      } else {
        fresh?.release?.();
      }
    }

    if (!candidate) {
      const mirrorFallback = fallbackMirrorUpdate ?? (
        opts.mirrorFetch || !opts.checkRoute
          ? (await probeMirrorDesktopUpdate({
              currentVersion,
              primaryVersion: version,
              allowEqualToPrimary: true,
              platform,
              fetchImpl: opts.mirrorFetch,
            })) ?? undefined
          : undefined
      );
      if (gen !== downloadGeneration) return;
      publish({
        kind: 'error',
        message: (primaryErr as any)?.message || String(primaryErr),
        version,
        ...(mirrorFallback ? { mirrorUpdate: mirrorFallback } : {}),
      });
      throw primaryErr;
    }

    if (fallbackRoute === 'mirror' && !fallbackMirrorUpdate) {
      fallbackMirrorUpdate = extractMirrorFallbackFromHandle(candidate, currentVersion, version, platform);
    }

    // Smoothly reset progress for the backup route without flashing an error modal.
    publish({
      kind: 'downloading',
      version: candidate.version,
      currentVersion,
      source: fallbackRoute,
      percent: 0,
      downloaded: 0,
      canSwitchRoute: !!routeChecker,
    });
    try {
      await runDownloadWithProgress(
        candidate,
        { version: candidate.version, currentVersion, source: fallbackRoute, canSwitchRoute: !!routeChecker },
        gen,
      );
      if (gen !== downloadGeneration) return;
      usedRoute = fallbackRoute;
      lastError = undefined;
    } catch (backupErr) {
      if (gen !== downloadGeneration) return;
      lastError = backupErr;
      const mirrorFallback = fallbackMirrorUpdate ?? (
        opts.mirrorFetch || !opts.checkRoute
          ? (await probeMirrorDesktopUpdate({
              currentVersion,
              primaryVersion: version,
              allowEqualToPrimary: true,
              platform,
              fetchImpl: opts.mirrorFetch,
            })) ?? undefined
          : undefined
      );
      if (gen !== downloadGeneration) return;
      publish({
        kind: 'error',
        message: (backupErr as any)?.message || String(backupErr),
        version,
        ...(mirrorFallback ? { mirrorUpdate: mirrorFallback } : {}),
      });
      throw backupErr;
    }
  }

  if (lastError) throw lastError;
  await finishDesktopInstall(usedRoute, opts, gen);
}

/** #7001 PR2/2 — 桌面端下载中一键切换至另一签名校验源（ModelScope 国内镜像 ↔ GitHub），严格保留 minisign .sig 校验。 */
export async function switchDesktopUpdateRoute(targetRoute?: UpdateRoute): Promise<void> {
  if (state.kind !== 'downloading' || state.installing || state.switchingRoute) return;
  const currentRoute = state.source ?? activeDownloadRoute;
  const nextRoute = targetRoute ?? (currentRoute ? otherRoute(currentRoute) : undefined);
  if (!nextRoute || nextRoute === currentRoute) return;
  const version = state.version;
  const currentVersion = state.currentVersion ?? activeCurrentVersion ?? APP_VERSION;
  const total = state.total;
  const opts = activeInstallOpts;
  const routeChecker = opts.checkRoute ?? activeRouteChecker;
  if (!canSwitchDesktopRoute(currentRoute, version)) return;

  const switchGen = ++downloadGeneration;
  const oldHandle = activeDownloadHandle;
  activeDownloadHandle = undefined;

  publish({
    kind: 'downloading',
    version,
    currentVersion,
    source: nextRoute,
    percent: 0,
    downloaded: 0,
    total,
    canSwitchRoute: false,
    switchingRoute: true,
  });

  await Promise.resolve(oldHandle?.cancel?.()).catch(() => undefined);
  if (switchGen !== downloadGeneration) return;

  let candidate: DesktopRouteUpdateHandle | null = null;
  const backupRoute = backupUpdate ? (backupUpdate.source ?? desktopUpdateSource(backupUpdate.rawJson)) : undefined;
  const backupCmp = backupUpdate ? compareVersions(backupUpdate.version, version) : null;
  if (backupUpdate && backupRoute === nextRoute && backupCmp !== null && backupCmp >= 0) {
    candidate = backupUpdate;
    backupUpdate = undefined;
  } else if (routeChecker) {
    const fresh = await routeChecker(nextRoute, nextRoute === 'mirror' ? DESKTOP_MIRROR_ROUTE_TIMEOUT_MS : DESKTOP_ROUTE_CHECK_TIMEOUT_MS).catch(() => null);
    if (switchGen !== downloadGeneration) { fresh?.release?.(); return; }
    const freshCmp = fresh ? compareVersions(fresh.version, version) : null;
    if (fresh && freshCmp !== null && freshCmp >= 0) {
      candidate = fresh;
    } else {
      fresh?.release?.();
    }
  }

  if (!candidate) {
    if (switchGen !== downloadGeneration) return;
    publish({
      kind: 'error',
      message: 'Update not found (404)',
      version,
      ...(fallbackMirrorUpdate ? { mirrorUpdate: fallbackMirrorUpdate } : {}),
    });
    return;
  }

  try {
    await runDownloadWithProgress(
      candidate,
      { version: candidate.version, currentVersion, source: nextRoute, canSwitchRoute: !!routeChecker },
      switchGen,
    );
    if (switchGen !== downloadGeneration) return;
    await finishDesktopInstall(nextRoute, opts, switchGen);
  } catch (err: any) {
    if (switchGen !== downloadGeneration) return;
    publish({
      kind: 'error',
      message: err?.message || String(err),
      version,
      ...(fallbackMirrorUpdate ? { mirrorUpdate: fallbackMirrorUpdate } : {}),
    });
  }
}

/** web 验收夹具用(UpdatePromptFixtureScreen):直接摆出一个状态来截图。生产代码不调用。 */
export function __showDesktopUpdateForFixture(next: DesktopUpdateState) {
  dismissed = false;
  dismissedVersion = undefined;
  publish(next);
}

/** 测试用:把模块状态复位。 */
export function __resetDesktopUpdaterForTest(opts: { now?: () => number } = {}) {
  downloadGeneration++;
  activeDownloadHandle = undefined;
  activeDownloadRoute = undefined;
  activeInstallOpts = {};
  clockNow = opts.now ?? (() => Date.now());
  clearStagedUpdates();
  state = { kind: 'idle' };
  activeRouteChecker = undefined;
  activePlatform = undefined;
  activeCurrentVersion = undefined;
  lastCheckedAt = undefined;
  checkInFlight = undefined;
  fromManualCheck = false;
  dismissed = false;
  dismissedVersion = undefined;
  notify();
}
