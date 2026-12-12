import type { HostSupervisorDaemon, HubNode, NodeLifecycleRequest } from './api';
import { registerTranslations, t } from './i18n';
import { ADOPT_REFUSAL_COPY } from './adopt-refusal-copy';
registerTranslations({
  'adopt.title': ['节点托管', 'Node hosting'],
  'adopt.entry': ['设置托管', 'Set up hosting'],
  'adopt.managedBadge': ['已托管', 'Hosted'],
  'adopt.serviceLabel': ['托管服务', 'Hosting service'],
  'adopt.chooseService': ['选择托管服务', 'Choose hosting service'],
  'adopt.explain': ['只登记当前节点，不会重启进程。', 'This only registers the current node and will not restart its process.'],
  'adopt.path': ['节点工作目录', 'Node working directory'],
  'adopt.pathPlaceholder': ['输入节点所在机器上的完整工作目录', 'Enter the full working directory on the node machine'],
  'adopt.confirm': ['启用托管', 'Enable hosting'],
  'adopt.submitting': ['正在提交托管请求…', 'Submitting hosting request…'],
  'adopt.submittingAction': ['正在提交操作…', 'Submitting action…'],
  'adopt.cancel': ['取消', 'Cancel'],
  'adopt.collapse': ['收起', 'Collapse'],
  'adopt.start': ['启动', 'Start'], 'adopt.stop': ['停止', 'Stop'],
  'adopt.restart': ['重启', 'Restart'],
  'adopt.restartHint': ['收编节点请先停止再启动。', 'Stop then start an adopted node.'],
  'adopt.confirmStop': ['停止会中断节点进程，但保留配置。确认停止？', 'Stopping interrupts the node process but preserves configuration. Stop now?'],
  'adopt.confirmStart': ['按已验证的原启动方式启动此节点？', 'Start this node using its verified original launch method?'],
  'adopt.pending': ['正在等待托管服务确认…', 'Waiting for hosting service confirmation…'],
  'adopt.success': ['操作已完成', 'Operation completed'],
  'adopt.adoptSuccess': ['已启用托管', 'Hosting enabled'],
  'adopt.uncertain': ['尚未确认结果，请先刷新状态', 'Result is not confirmed yet. Please refresh status first.'],
  'adopt.refreshStatus': ['刷新状态', 'Refresh status'],
  'adopt.empty': ['目前没有可用的托管服务', 'No hosting service is currently available.'],
  'adopt.emptyNoHostDaemon': ['这台机器（{host}）上未找到托管服务，请联系管理员检查安装情况', 'No hosting service was found on this machine ({host}). Contact an administrator to check the installation.'],
  'adopt.emptyHostOffline': ['这台机器（{host}）上的托管服务当前离线，请先在这台机器上启动服务', 'The hosting service on this machine ({host}) is currently offline. Start the service on this machine first.'],
  'adopt.emptyHostUnsupported': ['这台机器（{host}）上的当前服务未开放托管，请管理员检查版本和允许托管的目录', 'The service on this machine ({host}) has not enabled hosting yet. Ask an administrator to check the version and allowed directories.'],
  'adopt.loadingDaemons': ['正在检查这台机器能否托管…', 'Checking whether this machine can host the node…'],
  'adopt.listFailed': ['没能读取托管状态（{error}）', 'Could not read hosting status ({error})'],
  'adopt.retry': ['重新检查', 'Check again'],
  'adopt.failed': ['操作未完成，请检查托管服务状态或联系管理员。', 'Operation did not complete. Check the hosting service or contact an administrator.'],
  'adopt.failedCode': ['操作未完成（{code}），请检查托管服务状态或联系管理员。', 'Operation did not complete ({code}). Check the hosting service or contact an administrator.'],
  'adopt.socket': ['需要验证过的私有 tmux socket；默认 socket 不允许远程启动。', 'A verified private tmux socket is required; the default socket cannot be started remotely.'],
  'adopt.evidence': ['缺少可靠的进程或启动证据，已拒绝操作。请在节点机器上检查。', 'Process or launch evidence is missing. Operation refused; check the node machine.'],
  'adopt.binding': ['托管绑定缺失或已撤销，请重新启用托管。', 'Hosting binding is missing or revoked. Enable hosting again.'],
  'adopt.denied': ['没有操作权限，或目标不在当前网络。', 'Permission denied or target is outside this network.'],
  'adopt.pathError': ['请填写允许托管范围内的绝对工作目录。', 'Enter an absolute working directory within the allowed hosting roots.'],
});
export const adoptionSupported = (node: HubNode) =>
  (node.managed === 'none' || node.managed === 'adopted' || node.managed === 'created') && node.adoption !== undefined;
export const isAdopted = (node: HubNode) => adoptionSupported(node) && (node.managed === 'adopted' || node.adoption?.status === 'active');
export function adoptionOutcome(kind: NodeLifecycleRequest['kind'], status: string): 'pending' | 'success' | 'failed' {
  if (status === 'pending' || status === 'delivered') return 'pending';
  return status === ({ adopt: 'active', start: 'started', stop: 'stopped', delete: 'stopped' }[kind]) ? 'success' : 'failed';
}
export function adoptionError(error: unknown): string {
  // Hub refusal codes (board #747): a specific problem + fix, never the generic text.
  if (typeof error === 'string' && Object.prototype.hasOwnProperty.call(ADOPT_REFUSAL_COPY, error)) return t(`adopt.code.${error}`);
  const key = error === 'adopt_explicit_private_socket_required' ? 'socket'
    : ['adopt_start_evidence_missing', 'adopt_stop_evidence_missing', 'adopt_process_generation_changed'].includes(String(error)) ? 'evidence'
    : ['adopt_active_binding_required', 'adopt_binding_revoked_during_start', 'adopt_binding_unavailable'].includes(String(error)) ? 'binding'
    : ['adopt_forbidden', 'user_token_required'].includes(String(error)) ? 'denied'
    : ['invalid_workdir', 'adopt_workdir_outside_roots', 'adopt_roots_not_configured'].includes(String(error)) ? 'pathError'
    : error === 'adopted_restart_requires_daemon' ? 'restartHint' : 'failed';
  // Unknown code: show it so the owner can report it; free text (may hold paths) stays hidden.
  if (key === 'failed' && typeof error === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(error)) return t('adopt.failedCode', { code: error });
  return t(`adopt.${key}`);
}

/** 主机名比较：忽略大小写和域名后缀（daemon 可能报 FQDN，节点报短名）。 */
export function sameHost(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (h: string | null | undefined) => (h ?? '').trim().toLowerCase().split('.')[0];
  return !!norm(a) && norm(a) === norm(b);
}

/** 节点所在机器上的 daemon。节点没报主机名时不按机器筛（由人挑）。 */
export function daemonsOnHost(daemons: readonly HostSupervisorDaemon[], hostname: string | null | undefined): HostSupervisorDaemon[] {
  return hostname && hostname.trim() ? daemons.filter(d => sameHost(d.hostname, hostname)) : [...daemons];
}

export type AdoptEmptyReason = 'no_daemon_on_host' | 'host_daemon_offline' | 'host_daemon_not_capable' | 'no_adopt_capable';

/** Daemon picker state. A failed/timed-out list read is NOT "no daemon supports adoption":
 * a slow Hub (12 s client timeout) used to show that sentence and grey out the confirm button. */
export type AdoptDaemonList =
  | { kind: 'loading' }
  | { kind: 'failed'; error: string }
  | { kind: 'ready'; daemons: HostSupervisorDaemon[]; emptyReason?: AdoptEmptyReason; hostname?: string };

/**
 * 筛选可收编当前节点的候选 daemon（admin 2026-11-29 截图：Windows 节点收编弹窗列出了 3 台别的 Linux daemon，含离线）：
 * 1. 节点有主机名时，只保留同一台机器上的 daemon（跨机不可能收编）；
 * 2. 排除明确离线的 daemon（online === false）；
 * 3. 只保留上报了 adopt_capable === true 的 daemon；
 * 4. 结果为空时给出具体原因（本机无 daemon / 本机 daemon 离线 / 本机 daemon 不支持收编），不再误列跨机或离线 daemon。
 */
export function adoptDaemonList(
  result: { ok: true; daemons: HostSupervisorDaemon[] } | { ok: false; error?: string },
  hostname?: string | null,
): AdoptDaemonList {
  if (!result.ok) return { kind: 'failed', error: result.error || 'unknown' };
  const host = hostname?.trim() || '';
  const onHost = daemonsOnHost(result.daemons, host || null);
  const onlineOnHost = onHost.filter(d => d.online !== false);
  const capable = onlineOnHost.filter(d => d.adopt_capable === true);
  if (capable.length > 0) return { kind: 'ready', daemons: capable };
  if (host) {
    const emptyReason: AdoptEmptyReason =
      onHost.length === 0 ? 'no_daemon_on_host'
        : onlineOnHost.length === 0 ? 'host_daemon_offline'
          : 'host_daemon_not_capable';
    return { kind: 'ready', daemons: [], emptyReason, hostname: host };
  }
  return { kind: 'ready', daemons: [], emptyReason: 'no_adopt_capable' };
}

export function adoptEmptyMessage(list: Extract<AdoptDaemonList, { kind: 'ready' }>): string {
  const host = list.hostname ?? '';
  switch (list.emptyReason) {
    case 'no_daemon_on_host': return t('adopt.emptyNoHostDaemon', { host });
    case 'host_daemon_offline': return t('adopt.emptyHostOffline', { host });
    case 'host_daemon_not_capable': return t('adopt.emptyHostUnsupported', { host });
    default: return t('adopt.empty');
  }
}

/**
 * #6152 — Pure UI phase resolver for NodeAdoptionControls (embedded Fork modal & standalone detail).
 * Enforces: never render directory input or submit button while checking, failed, or empty;
 * never render duplicate entry button while expanded; never render inner cancel when embedded.
 */
export type AdoptSetupPhase = 'collapsed' | 'pending' | 'checking' | 'failed' | 'empty' | 'ready';

export interface AdoptViewSpec {
  phase: AdoptSetupPhase;
  showEntryButton: boolean;
  showPathInput: boolean;
  showSubmitButton: boolean;
  showRecheckButton: boolean;
  showCollapseButton: boolean;
  showServicePicker: boolean;
  showReadonlyService: boolean;
  canSubmit: boolean;
}

export function resolveAdoptSetupView(input: {
  embedded: boolean;
  expanded: boolean;
  hasPending: boolean;
  list: AdoptDaemonList;
  selectedDaemonId: string;
  path: string;
  busy: boolean;
}): AdoptViewSpec {
  const { embedded, expanded, hasPending, list, selectedDaemonId, path, busy } = input;
  if (hasPending) {
    return {
      phase: 'pending',
      showEntryButton: false,
      showPathInput: false,
      showSubmitButton: false,
      showRecheckButton: false,
      showCollapseButton: false,
      showServicePicker: false,
      showReadonlyService: false,
      canSubmit: false,
    };
  }
  if (!embedded && !expanded) {
    return {
      phase: 'collapsed',
      showEntryButton: true,
      showPathInput: false,
      showSubmitButton: false,
      showRecheckButton: false,
      showCollapseButton: false,
      showServicePicker: false,
      showReadonlyService: false,
      canSubmit: false,
    };
  }
  if (list.kind === 'loading') {
    return {
      phase: 'checking',
      showEntryButton: false,
      showPathInput: false,
      showSubmitButton: false,
      showRecheckButton: false,
      showCollapseButton: !embedded,
      showServicePicker: false,
      showReadonlyService: false,
      canSubmit: false,
    };
  }
  if (list.kind === 'failed') {
    return {
      phase: 'failed',
      showEntryButton: false,
      showPathInput: false,
      showSubmitButton: false,
      showRecheckButton: true,
      showCollapseButton: !embedded,
      showServicePicker: false,
      showReadonlyService: false,
      canSubmit: false,
    };
  }
  if (list.daemons.length === 0) {
    return {
      phase: 'empty',
      showEntryButton: false,
      showPathInput: false,
      showSubmitButton: false,
      showRecheckButton: true,
      showCollapseButton: !embedded,
      showServicePicker: false,
      showReadonlyService: false,
      canSubmit: false,
    };
  }
  const hasValidDaemon = !!selectedDaemonId && list.daemons.some(d => d.daemon_node_id === selectedDaemonId);
  return {
    phase: 'ready',
    showEntryButton: false,
    showPathInput: true,
    showSubmitButton: true,
    showRecheckButton: false,
    showCollapseButton: !embedded,
    showServicePicker: list.daemons.length > 1,
    showReadonlyService: list.daemons.length === 1,
    canSubmit: !busy && hasValidDaemon && path.trim().length > 0,
  };
}

/** Auto-select when exactly 1 candidate exists; clear stale choice when candidate list changes. */
export function reconcileSelectedDaemon(current: string, list: AdoptDaemonList): string {
  if (list.kind !== 'ready') return current;
  if (current && list.daemons.some(d => d.daemon_node_id === current)) return current;
  return list.daemons.length === 1 ? list.daemons[0].daemon_node_id : '';
}
