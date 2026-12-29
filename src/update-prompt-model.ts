/**
 * 更新弹窗(安卓 / 桌面)要显示的文字 —— 纯函数,ck 测试直接跑;组件只负责摆放。
 * 「当前版本 vX → 新版本 vY」、大小、进度、失败提示都从这里出。下载来源是内部细节,这里一个字都不写。
 */
import { formatEta } from './download-eta';
import { RELEASE_NOTES_LINK_LABEL, type AndroidUpdateState } from './android-update-core';
import { parseReleaseNotes, type NoteGroup } from './release-notes';
import { updateErrorReason, type DesktopMirrorUpdate, type DesktopUpdateState } from './update-check-state';
import { alternateApkRoute, formatDownloadSpeed, formatProgressBytes, formatSize, otherRoute, routeDisplayName, switchRouteLabel, type UpdateRoute } from './update-route';

const plain = (v: string | undefined) => String(v ?? '').replace(/^(?:desktop-)?v/, '');

export type VersionLine = { current?: string; next: string };
export const versionLine = (current: string | undefined, next: string): VersionLine =>
  ({ current: current ? `v${plain(current)}` : undefined, next: `v${plain(next)}` });

export type AndroidPromptView = {
  title: string;
  versions: VersionLine;
  /** 「77.0 MB」;大小未知就空 */
  meta: string;
  /** 下载中那一行:「正在下载 · 12.3 / 77.0 MB · 16%」 */
  progressLine?: string;
  /** 同一份进度拆开给进度条用:百分比(未知 = 不确定进度)、「12.3 / 77.0 MB」、是否在校验 */
  progress?: DownloadProgressView;
  /** 下载失败:一句话 +(只在不是网络问题时)一句原因 */
  errorTitle?: string;
  errorDetail?: string;
  primary?: { label: string; action: 'download' | 'retry' | 'install' };
  showOpenSettings: boolean;
  showLater: boolean;
};

export type DownloadProgressView = {
  percent?: number;
  bytes?: string;
  verifying: boolean;
  /** 预计剩余秒数(桌面更新下载);null/缺失 = 还看不出速度。 */
  etaSeconds?: number | null;
  /** #7001: 仅 Android 下载中展示当前线路、实时速度与一键切源。 */
  route?: UpdateRoute;
  routeLabel?: string;
  speedText?: string;
  slow?: boolean;
  switchTarget?: UpdateRoute;
  switchLabel?: string;
  switchingRoute?: boolean;
};
/**
 * 更新弹窗里的「发布日期」（admin 2026-10-27：更新页要能看出这一版是什么时候发的）。
 *
 * 数据来自 GitHub release 的 `published_at`（ISO 8601）。只显示到**日**：用户关心的是
 * “这是新发的还是很久以前的”，精确到秒既没用又占地方。
 * 解析不出来（老客户端 / 字段缺失 / 格式异常）⇒ 返回 undefined，**不显示**，绝不猜一个日期。
 */
export const formatReleaseDate = (iso: string | undefined): string | undefined => {
  const raw = String(iso ?? '').trim();
  if (!raw) return undefined;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return undefined;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** 「79.0 MB」+「2026-10-27」→「2026-10-27 · 79.0 MB」；缺哪半就只显示另一半。 */
export const releaseMetaLine = (publishedAt: string | undefined, size: string): string =>
  [formatReleaseDate(publishedAt), size].filter(Boolean).join(' · ');

const clampPercent = (p: number | undefined) => (p == null || !Number.isFinite(p) ? undefined : Math.max(0, Math.min(100, Math.round(p))));

/** 下载失败的统一说法。下载来源/切换/每个来源的原因都是内部细节,不展示(Vincent 2026-09-26)。 */
export const DOWNLOAD_FAILED_TITLE = '下载失败，请检查网络后重试';
/** 换网络也没用、用户需要知道的本机原因(存储满、校验不过)才多写一句。 */
const LOCAL_REASON = /存储空间|sha256/;

export function androidPromptView(state: AndroidUpdateState, opts: { currentVersion: string; lang?: 'zh' | 'en' }): AndroidPromptView | null {
  if (!('apk' in state)) return null;
  const lang = opts.lang ?? 'zh';
  const view: AndroidPromptView = {
    title: state.kind === 'ready' ? '安装新版本' : '发现新版本',
    versions: versionLine(opts.currentVersion, state.version),
    meta: releaseMetaLine((state as { publishedAt?: string }).publishedAt, formatSize(state.apk.size) ?? ''),
    showOpenSettings: state.kind === 'ready' && state.installAttempted,
    showLater: state.kind !== 'downloading',
  };
  switch (state.kind) {
    case 'available':
      view.primary = { label: '立即更新', action: 'download' };
      break;
    case 'downloading': {
      if (state.verifying) {
        view.progressLine = '正在校验安装包（sha256）…';
        view.progress = { verifying: true };
      } else {
        const bytes = formatProgressBytes(state.written, state.total ?? state.apk.size);
        const pct = state.percent == null ? undefined : `${state.percent}%`;
        const switchTarget = alternateApkRoute(state.route, state.version, state.apk) ?? undefined;
        view.progressLine = ['正在下载', bytes, pct].filter(Boolean).join(' · ');
        view.progress = {
          percent: clampPercent(state.percent),
          bytes,
          verifying: false,
          route: state.route,
          routeLabel: state.route ? routeDisplayName(state.route, lang) : undefined,
          speedText: formatDownloadSpeed(state.speedBps),
          slow: state.slow === true,
          switchTarget,
          switchLabel: switchTarget ? switchRouteLabel(switchTarget, lang) : undefined,
          switchingRoute: state.switchingRoute === true,
        };
      }
      break;
    }
    case 'download-error':
      view.errorTitle = DOWNLOAD_FAILED_TITLE;
      if (LOCAL_REASON.test(state.message)) view.errorDetail = state.message;
      view.primary = { label: '重试', action: 'retry' };
      break;
    case 'ready':
      view.primary = { label: state.installAttempted ? '重新安装' : '安装', action: 'install' };
      break;
  }
  return view;
}

/**
 * 更新页正文:解析后的分组;一组都没有(哪儿都找不到这一版的说明)时不写通用空话,
 * 给一个「查看更新说明」链接到 GitHub release 页(owner 2026-09-30 截图)。
 */
export type AndroidNotesView = { groups: NoteGroup[]; link?: { label: string; url: string } };
export function androidNotesView(notes: string | null | undefined, opts: { currentVersion?: string; targetVersion?: string; releaseUrl: string }): AndroidNotesView {
  const groups = parseReleaseNotes(notes, { currentVersion: opts.currentVersion, targetVersion: opts.targetVersion });
  return groups.length ? { groups } : { groups, link: { label: RELEASE_NOTES_LINK_LABEL, url: opts.releaseUrl } };
}

export type DesktopPromptView = {
  versions: VersionLine;
  /** 「2026-10-27 发布」；取不到发布日期就不画这一行（admin 2026-10-27）。 */
  released?: string;
  progressLine?: string;
  progress?: DownloadProgressView;
  /** #6094 方案 B′：主源回落旧版、镜像有更高版本时的手动下载信息。 */
  mirrorOnly?: boolean;
  mirrorUpdate?: DesktopMirrorUpdate;
  /** #6737：双源自动下载均失败但同版 ModelScope 镜像直链可用时的可读错误原因。 */
  errorMessage?: string;
};

export function desktopPromptView(state: DesktopUpdateState, fallbackCurrent: string, opts: { lang?: 'zh' | 'en' } = {}): DesktopPromptView | null {
  const lang = opts.lang ?? 'zh';
  if (state.kind === 'error' && state.mirrorUpdate) {
    const released = formatReleaseDate(state.mirrorUpdate.publishedAt);
    return {
      versions: versionLine(fallbackCurrent, state.version ?? state.mirrorUpdate.version),
      ...(released ? { released: `${released} 发布` } : {}),
      mirrorOnly: true,
      mirrorUpdate: state.mirrorUpdate,
      errorMessage: updateErrorReason(state.message),
    };
  }
  if (state.kind === 'up-to-date' && state.mirrorUpdate) {
    const released = formatReleaseDate(state.mirrorUpdate.publishedAt);
    return {
      versions: versionLine(fallbackCurrent, state.mirrorUpdate.version),
      ...(released ? { released: `${released} 发布` } : {}),
      mirrorOnly: true,
      mirrorUpdate: state.mirrorUpdate,
    };
  }
  if (state.kind !== 'available' && state.kind !== 'downloading') return null;
  const view: DesktopPromptView = {
    versions: versionLine(state.currentVersion ?? fallbackCurrent, state.version),
    ...(state.kind === 'available' && state.mirrorUpdate ? { mirrorUpdate: state.mirrorUpdate } : {}),
  };
  const released = formatReleaseDate((state as { publishedAt?: string }).publishedAt);
  if (released) view.released = `${released} 发布`;
  if (state.kind === 'downloading') {
    const bytes = formatProgressBytes(state.downloaded, state.total);
    const pct = state.percent == null ? undefined : `${state.percent}%`;
    const eta = formatEta(state.etaSeconds ?? null);
    const switchTarget = !state.installing && state.canSwitchRoute && state.source ? otherRoute(state.source) : undefined;
    view.progressLine = ['正在下载安装…', bytes, pct, eta ? `剩余约 ${eta}` : undefined].filter(Boolean).join(' · ');
    view.progress = {
      percent: clampPercent(state.percent),
      bytes,
      verifying: state.installing === true,
      etaSeconds: state.etaSeconds ?? null,
      route: state.source,
      routeLabel: state.source ? routeDisplayName(state.source, lang) : undefined,
      speedText: formatDownloadSpeed(state.speedBps ?? undefined),
      slow: state.slow === true,
      switchTarget,
      switchLabel: switchTarget ? switchRouteLabel(switchTarget, lang) : undefined,
      switchingRoute: state.switchingRoute === true,
    };
  }
  return view;
}

/**
 * 哪个窗口挂桌面更新弹窗、挂成什么样(owner 0.2.145:设置独立成窗 #483 后,「关于 → 软件更新」
 * 显示「发现新版本 · 点击查看并安装」,点了没有任何反应 —— 设置窗不挂弹窗,而检查结果只存在于
 * 设置窗自己的 JS 上下文里,主窗口看不见)。
 *   'auto'   主窗口(及没有桌面壳的 web):启动 2.5s 后自动检查,有新版本就弹。
 *   'manual' 设置窗:不自动检查;只在**本窗口里手动点**检查、查到新版本时弹(安装也在这里完成)。
 *   null     分离聊天窗 / 多开工作区窗:不挂 —— 否则每个窗各弹一次(2026-09-06 截图)。
 */
export type DesktopPromptMode = 'auto' | 'manual' | null;
export function desktopPromptMode(win: { tauri: boolean; chat: boolean; workspace: boolean; settings: boolean }): DesktopPromptMode {
  if (!win.tauri) return 'auto';
  if (win.chat || win.workspace) return null;
  if (win.settings) return 'manual';
  return 'auto';
}

/** 弹窗开不开:有新版本/下载中才开;用户点关(dismissed)在非下载中时隐藏;manual 模式另要求这次结果来自用户手动点的检查。
 *  #6094 方案 B′：主源 up-to-date 但镜像有更高版本时，仅在用户手动检查（fromManualCheck）时弹窗提供手动下载，启动后台静默检查绝不弹窗打扰。 */
export function desktopPromptVisible(
  state: DesktopUpdateState,
  opts: { mode: Exclude<DesktopPromptMode, null>; fromManualCheck: boolean; dismissed?: boolean },
): boolean {
  if (state.kind === 'error' && state.mirrorUpdate) {
    return !opts.dismissed;
  }
  if (state.kind === 'up-to-date' && state.mirrorUpdate) {
    if (opts.dismissed) return false;
    return opts.fromManualCheck;
  }
  if (state.kind !== 'available' && state.kind !== 'downloading') return false;
  if (opts.dismissed && state.kind !== 'downloading') return false;
  return opts.mode === 'auto' || opts.fromManualCheck;
}
