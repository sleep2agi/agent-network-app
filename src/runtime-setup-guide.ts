import { readinessFor, type ReadinessInput } from './runtime-readiness';
import { isCodexInstallUnconfirmedGate, type RuntimeInstallEntry } from './runtime-install-model';
import { unavailableAiCommand } from './unavailable-ai-reason';

// Only offer primary runtimes the current screen actually supports. The SDK
// compatibility row and Windows' independent Codex path have different contracts.
export const GUIDE_IDS = ['codex-app-server', 'antigravity-acp'] as const;
export type GuideId = typeof GUIDE_IDS[number];

const TOOLS = {
  'codex-app-server': { name: 'Codex', brand: 'codex', account: 'ChatGPT', cli: 'Codex CLI' },
  'antigravity-acp': { name: 'Antigravity', brand: 'antigravity', account: 'Google', cli: 'Antigravity CLI' },
} as const;
export const guideTool = (id: GuideId) => TOOLS[id];

export function guideTargets(host: ReadinessInput, supported: (id: GuideId) => boolean) {
  return GUIDE_IDS.filter(id => supported(id) && host.runtime_readiness?.[id]?.state !== 'unsupported_version');
}

export function guidePlan(host: ReadinessInput, id: GuideId, install: RuntimeInstallEntry) {
  const view = readinessFor(host, id);
  const tool = guideTool(id);
  const installing = id === 'codex-app-server' && isCodexInstallUnconfirmedGate(install);
  const status = installing ? 'pending' : view.state ?? 'unknown';
  const canSelect = !installing && view.selectable && host.runtime_readiness?.[id]?.state !== 'unsupported_version';
  const command = unavailableAiCommand(id, status);
  // Deliberately independent of all strings received from the host. The user
  // can paste this into an Agent on the target machine, not into a terminal.
  const agentPrompt = status === 'missing_cli' || status === 'unknown'
    ? `请在当前电脑上检查 ${tool.cli} 是否可用。缺少时先征得我同意，再按官方说明安装，确认运行 ANet 守护进程的用户能找到它。需要登录时停下来让我本人用 ${tool.account} 账号完成。不要读取或输出密钥、验证码，不要改动现有节点。完成后提醒我回 ANet 重新检测。`
    : status === 'not_logged_in' && command
    ? `请在运行 ANet 守护进程的系统用户下，帮我启动 ${tool.name} 的登录流程（${command}）。打开授权页后停下来，让我自己用 ${tool.account} 账号登录。不要查看、记录或转发验证码和密钥，不要改动其他账号。登录完成后提醒我回 ANet 重新检测。`
    : null;
  return { ...tool, status, canSelect, command, agentPrompt, detected: view.cliDetected,
    warning: view.sharedLoginWarning };
}

export function guideSummary(plan: ReturnType<typeof guidePlan>) {
  switch (plan.status) {
    case 'pending': return '正在核实安装结果';
    case 'missing_cli': return `先安装 ${plan.cli}`;
    case 'not_logged_in': return `用 ${plan.account} 账号登录`;
    case 'no_network': return '先检查主机网络';
    case 'ready': return `${plan.name} 已就绪`;
    case 'unknown': return plan.detected ? '已找到工具，登录状态待确认' : '主机尚未确认安装和登录';
  }
}
