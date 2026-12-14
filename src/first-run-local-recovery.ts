// #6241 —— 首次打开体验修复纯逻辑模型：
// 1. 已有 Hub 登录页一键返回「本机试用 / 本地模式」的显示判据；
// 2. 首次启动本机服务（local daemon）安装超时/失败时，完整保留原始具体错误原因与步骤日志；
// 3. 「原地重试」严格幂等：不重建工作区（绝不重调 startLocalHub），先检测本机与 Hub 状态，
//    若上一次超时后本机 daemon 实际已就绪并在线则直接复用（0 重复注册），并自带并发互斥锁防连点。
import {
  afterAutoDaemon,
  autoDaemonPlan,
  hubDaemonView,
  installBlocker,
  type HubDaemonView,
  type HubDaemonViewInput,
  type LocalDaemonInstallReport,
  type LocalDaemonScan,
} from './local-daemon';

export interface LoginBackToLocalContext {
  isDesktop: boolean;
  hasActiveProfile: boolean;
  isReauth: boolean;
  showRemoteLogin: boolean;
}

/** 仅在桌面端首次进入、从本机入口误点「使用已有 Hub 登录」时展示一键返回本机试用入口。 */
export function canReturnToLocalFromLogin(ctx: LoginBackToLocalContext): boolean {
  return Boolean(ctx.isDesktop && !ctx.hasActiveProfile && !ctx.isReauth && ctx.showRemoteLogin);
}

/** 桌面端 Local workspace 空/失败恢复主路径默认折叠命令行排查，不要求新手先敲命令。 */
export function shouldCollapsePickerCli(isDesktopLocalHub: boolean): boolean {
  return Boolean(isDesktopLocalHub);
}

export interface LocalDaemonInitialFailure {
  /** 面向用户的友好可读原因（完整保留原始具体错误上下文，不退化为笼统文案）。 */
  summary: string;
  /** 原始失败/超时原因原文（report.error、失败步骤输出或抛出异常文本）。 */
  rawReason: string;
  /** 是否为超时类失败。 */
  timedOut: boolean;
  /** 失败发生阶段。 */
  phase: 'scan' | 'install';
  /** 失败前已拿到的本机扫描快照（若有）。 */
  scan: LocalDaemonScan | null;
  /** 原始安装步骤报告（含每步状态与输出，若有）。 */
  report: LocalDaemonInstallReport | null;
  capturedAt: number;
}

const TIMEOUT_RE = /超时|timed?\s*out|timeout|etimedout|deadline/i;

function extractRawReason(input: {
  error?: unknown;
  report?: LocalDaemonInstallReport | null;
}): string {
  const reportErr = typeof input.report?.error === 'string' ? input.report.error.trim() : '';
  if (reportErr) return reportErr;

  const failedStep = input.report?.steps?.find(step => !step.ok);
  if (failedStep) {
    const out = failedStep.output.trim();
    const firstLine = out ? out.split(/\r?\n/).find(line => line.trim())?.trim() ?? '' : '';
    return firstLine ? `${failedStep.name}：${firstLine}` : `${failedStep.name} 失败`;
  }

  if (input.error instanceof Error && input.error.message.trim()) {
    return input.error.message.trim();
  }
  const str = typeof input.error === 'string' ? input.error.trim() : String(input.error ?? '').trim();
  if (str && str !== 'undefined' && str !== 'null' && str !== '[object Object]') {
    return str;
  }
  return '本机服务安装未完成（未返回具体错误）';
}

export function buildLocalDaemonFailure(input: {
  phase: 'scan' | 'install';
  error?: unknown;
  report?: LocalDaemonInstallReport | null;
  scan?: LocalDaemonScan | null;
  now?: number;
}): LocalDaemonInitialFailure {
  const rawReason = extractRawReason(input);
  const stepTimedOut = (input.report?.steps ?? []).some(
    step => !step.ok && (TIMEOUT_RE.test(step.name) || TIMEOUT_RE.test(step.output)),
  );
  const timedOut = TIMEOUT_RE.test(rawReason) || stepTimedOut;

  let summary: string;
  if (input.phase === 'scan') {
    summary = rawReason.startsWith('本机环境检测') ? rawReason : `本机环境检测失败：${rawReason}`;
  } else if (timedOut) {
    summary = /^本机服务安装超时/.test(rawReason) ? rawReason : `本机服务安装超时：${rawReason}`;
  } else {
    summary = /^本机服务安装失败/.test(rawReason) ? rawReason : `本机服务安装失败：${rawReason}`;
  }

  return {
    summary,
    rawReason,
    timedOut,
    phase: input.phase,
    scan: input.scan ?? null,
    report: input.report ?? null,
    capturedAt: input.now ?? Date.now(),
  };
}

export interface FirstRunLocalDaemonResult {
  landing: 'agents' | 'picker';
  failure: LocalDaemonInitialFailure | null;
}

/**
 * 首次点「创建本地工作区」后衔接的本机 daemon 自动检测与安装：
 * - 平台不支持或已就绪 → 直接进 Agent 列表（failure=null）；
 * - 安装返回 ok=false 或任一步骤抛出异常（含超时）→ 落在选服务器恢复视图，但**完整保留初始失败原因与步骤日志**。
 */
export async function runFirstRunLocalDaemonSetup(deps: {
  scanLocalDaemon: () => Promise<LocalDaemonScan>;
  installLocalDaemon: () => Promise<LocalDaemonInstallReport>;
  onInstallStage?: () => void;
  now?: () => number;
}): Promise<FirstRunLocalDaemonResult> {
  let scan: LocalDaemonScan | null = null;
  let phase: 'scan' | 'install' = 'scan';
  try {
    scan = await deps.scanLocalDaemon();
    const plan = autoDaemonPlan(scan);
    if (plan !== 'install') {
      return { landing: afterAutoDaemon('skipped'), failure: null };
    }
    phase = 'install';
    deps.onInstallStage?.();
    const report = await deps.installLocalDaemon();
    const landing = afterAutoDaemon(report);
    if (landing === 'agents') {
      return { landing: 'agents', failure: null };
    }
    return {
      landing: 'picker',
      failure: buildLocalDaemonFailure({
        phase: 'install',
        report,
        scan,
        now: deps.now?.(),
      }),
    };
  } catch (error) {
    return {
      landing: 'picker',
      failure: buildLocalDaemonFailure({
        phase,
        error,
        scan,
        now: deps.now?.(),
      }),
    };
  }
}

export type IdempotentRetryOutcome =
  | { kind: 'already_ready'; scan: LocalDaemonScan; hubView: HubDaemonView; nodeId: string }
  | { kind: 'blocked'; scan: LocalDaemonScan; blocker: string; failure: LocalDaemonInitialFailure }
  | { kind: 'installed'; scan: LocalDaemonScan | null; hubView: HubDaemonView | null; report: LocalDaemonInstallReport }
  | { kind: 'failed'; scan: LocalDaemonScan | null; hubView: HubDaemonView | null; report: LocalDaemonInstallReport | null; failure: LocalDaemonInitialFailure };

export interface IdempotentRetryDeps {
  scanLocalDaemon: () => Promise<LocalDaemonScan>;
  installLocalDaemon: () => Promise<LocalDaemonInstallReport>;
  loadHubView: (nodeId: string | null | undefined, alias: string) => Promise<HubDaemonView>;
  now?: () => number;
}

/**
 * 幂等「原地重试」编排器：
 * 1. 绝不调用 startLocalHub（不重建/不动已有本地工作区）；
 * 2. 先只读扫描本机与 Hub 视角：若先前超时期间本机 daemon 已成功注册并在线可创建节点，
 *    直接返回 already_ready，**绝不重复调用 installLocalDaemon / 重复注册**；
 * 3. 若本机平台或 Hub 端点阻塞，返回 blocked 且保留清晰原因；
 * 4. 仅在确实未就绪时调用一次 installLocalDaemon，失败/超时继续完整保留最新具体原因。
 */
export async function runIdempotentLocalDaemonRetry(deps: IdempotentRetryDeps): Promise<IdempotentRetryOutcome> {
  let scan: LocalDaemonScan | null = null;
  try {
    scan = await deps.scanLocalDaemon();
  } catch (error) {
    return {
      kind: 'failed',
      scan: null,
      hubView: null,
      report: null,
      failure: buildLocalDaemonFailure({ phase: 'scan', error, now: deps.now?.() }),
    };
  }

  const blocker = installBlocker(scan);
  if (blocker) {
    return {
      kind: 'blocked',
      scan,
      blocker,
      failure: buildLocalDaemonFailure({ phase: 'scan', error: blocker, scan, now: deps.now?.() }),
    };
  }

  // 幂等预检：若本机 profile 与运行时版本均已就绪，先问 Hub 是否已经在线注册，避免超时后重复注册产生第二份节点。
  if (autoDaemonPlan(scan) === 'ready' && scan.profileExists && scan.nodeId) {
    try {
      const hubView = await deps.loadHubView(scan.nodeId, scan.daemonName);
      if (hubView.ok) {
        return { kind: 'already_ready', scan, hubView, nodeId: scan.nodeId };
      }
    } catch {
      // 查 Hub 视角失败时不误判就绪，继续走单次安装/启动修复
    }
  }

  try {
    const report = await deps.installLocalDaemon();
    let refreshedScan: LocalDaemonScan | null = scan;
    let refreshedHubView: HubDaemonView | null = null;
    try {
      refreshedScan = await deps.scanLocalDaemon();
      if (refreshedScan.profileExists) {
        refreshedHubView = await deps.loadHubView(refreshedScan.nodeId, refreshedScan.daemonName);
      }
    } catch {
      // 刷新扫描失败不覆盖安装结论
    }

    if (report.ok) {
      return { kind: 'installed', scan: refreshedScan, hubView: refreshedHubView, report };
    }
    return {
      kind: 'failed',
      scan: refreshedScan,
      hubView: refreshedHubView,
      report,
      failure: buildLocalDaemonFailure({
        phase: 'install',
        report,
        scan: refreshedScan,
        now: deps.now?.(),
      }),
    };
  } catch (error) {
    return {
      kind: 'failed',
      scan,
      hubView: null,
      report: null,
      failure: buildLocalDaemonFailure({
        phase: 'install',
        error,
        scan,
        now: deps.now?.(),
      }),
    };
  }
}

/** 便于纯单测构造 HubDaemonViewInput 的薄转发。 */
export function evaluateLocalDaemonHubView(input: HubDaemonViewInput): HubDaemonView {
  return hubDaemonView(input);
}
