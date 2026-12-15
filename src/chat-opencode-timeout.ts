export type OpenCodeWaitNotice =
  | { kind: 'openCodeQueue' | 'openCodeReply'; milliseconds: number }
  | { kind: 'openCodeExited' };

// Only translate complete failures from the OpenCode bridge. An aborted
// session, partial answer, quote or different sender must retain its own text.
export function openCodeWaitNotice(
  item: { status?: string | null; task_id?: string | null; result?: string | null; reply?: string | null },
  alias: string,
): OpenCodeWaitNotice | null {
  if (item.status !== 'failed' || !item.task_id) return null;
  const raw = (item.result ?? item.reply ?? '').trim();
  const tag = `[${alias}] `;
  const text = raw.startsWith(tag) ? raw.slice(tag.length) : raw;
  if (text === 'opencode 错误: OpenCode v2 serve exited while the network turn was pending') {
    return { kind: 'openCodeExited' };
  }
  const suffix = '可用 OPENCODE_TIMEOUT_MS 或 config.json flags.timeout / flags.opencodeTimeoutMs 调整（单位 ms，0 = 不设上限）。';
  if (!text.endsWith(suffix)) return null;
  const body = text.slice(0, -suffix.length);
  const queue = /^opencode 任务未提交：共享会话忙，([1-9]\d{0,9})( 分钟| 秒|ms) 内未获提交 —— 这段时间共享会话一直被 TUI 里的一轮占着（不是节点卡死），本任务没有发出，可稍后重发。排队上限可用 OPENCODE_ADMISSION_CAP_MS 调整（默认 10 分钟，0 = 不额外限制）。$/.exec(body);
  const match = queue ?? /^⏳ opencode 任务仍在节点的 TUI 会话里运行，没有被中止；bridge 等待回复已达 ([1-9]\d{0,9})( 分钟| 秒|ms) 上限，停止等待。这一轮的最终结果不会再自动回传到这里，请到节点 TUI 查看进度和结果。$/.exec(body);
  if (!match) return null;
  const milliseconds = Number(match[1]) * (match[2] === ' 分钟' ? 60_000 : match[2] === ' 秒' ? 1000 : 1);
  return { kind: queue ? 'openCodeQueue' : 'openCodeReply', milliseconds };
}
