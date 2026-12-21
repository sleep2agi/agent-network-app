import { PHONE_HEADER_TOUCH_MIN } from './chat-header-layout';
import type { HubTask } from './api';
import type { LiveView } from './call-session';
import { taskExecutionState, type TaskDiagnostic } from './task-execution';

export type CallDelivery = 'submitted' | 'queued' | 'working' | 'reply' | 'ended';
export type CallExit = { nodeId: string; taskId: string; state: CallDelivery } | { state: 'unverified' };

// A Hub acknowledgement and a "running" row alone are not evidence of pickup.
export function callDelivery(task: HubTask, diagnostic?: TaskDiagnostic | null): CallDelivery {
  switch (taskExecutionState(task, diagnostic)) {
    case 'consumed': return 'working';
    case 'finished': return [task.result, task.reply].some(s => typeof s === 'string' && s.trim()) ? 'reply' : 'ended';
    case 'failed': case 'ended': return 'ended';
    default: return task.status === 'queued' ? 'queued' : 'submitted';
  }
}

// Reserve header space before deciding which quota and context badges fit.
// Detached windows use an icon so they keep their draggable titlebar.
export function callEntryLayout(desktop: boolean, popout: boolean, width: number, gap: number, labelWidth: number) {
  const labeled = desktop && !popout && width >= 740 + labelWidth + gap;
  const button = labeled ? labelWidth : desktop ? 36 : PHONE_HEADER_TOUCH_MIN;
  return { labeled, button, remaining: Math.max(1, width - button - gap) };
}


export type CallCommand = 'hangUp' | 'quiet' | 'interrupt' | 'replay' | 'status' | 'cancel'
  | 'confirm' | 'stopTask' | 'text';

// Only complete, final utterances are classified. No substring matching or fuzzy
// command execution. In particular, “don't send” can never confirm a message.
export function callCommand(text: string, reviewingStop = false): CallCommand {
  const value = text.trim().toLowerCase().replace(/[\s,，。.!！?？]+/g, '');
  if (reviewingStop && /^(继续执行|继续工作|不要停|别停|keepgoing|keepworking)$/.test(value)) return 'cancel';
  if (/^(挂断|挂电话|结束通话|挂了吧|hangup|endcall)$/.test(value)) return 'hangUp';
  if (/^(先?别说了(查完发聊天)?|停止播报|关闭播报|只发聊天|静音播报|stopspeaking|silentmode|mutereplies)$/.test(value)) return 'quiet';
  if (/^(停|停一下|等一下|打住|打断(播报)?|暂停播报|cutaudio|pause|stop)$/.test(value)) return 'interrupt';
  if (/^(重说|重听|再说一遍|继续讲|继续说|继续播报|重复一遍|replay|repeat|saythatagain|resume)$/.test(value)) return 'replay';
  if (/^(进度|查(下|一下)?进度|汇报进度|现在进度|(?:现在|目前)?(?:到|做到|干到)哪[里儿]?了[啊吗]?|怎么样了|status|progress|anyupdates)$/.test(value)) return 'status';
  if (/^(不用发(送)?(了)?|取消(发送|草稿)?|先?(不要|别|不)发(送)?(了)?|丢弃|重来|discard|cancel(send)?|do(n['’]?t|not)send(it)?)$/.test(value)) return 'cancel';
  if (/^(确认发送|确认发出|confirmsend)$/.test(value)) return 'confirm';
  if (/^(停止任务|停止执行|停掉任务|取消任务|stoptask|canceltask)$/.test(value)) return 'stopTask';
  return 'text';
}

// Prefer omission to reading credentials, links, tools or log blocks aloud.
// The unabridged reply stays in the original chat; captions never become commands.
export function spokenSummary(raw: string): string {
  if (typeof raw !== 'string' || !raw.trim() ||
    /```|~~~|https?:|www\.|\/api\/|@|[A-Za-z0-9_+/=-]{22}|[0-9]{6}|(?:key|secret|password|cookie|token|bearer|authorization|private|session[_ -]?id|凭据|口令|密钥|密码|验证码|令牌|私钥|身份证|银行卡|确认发送|confirm send)/i.test(raw)) return '';
  const line = raw.split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith('#')) ?? '';
  const text = line.replace(/`[^`]*`/g, '').replace(/[*#_~>|]/g, '').replace(/\s+/g, ' ').trim();
  if (text.length < 2 || /[\[\]{}\\]|(?:^|\s)\/\w/.test(text)) return '';
  const sentence = text.match(/^.{2,126}?[。！？!?]|^.{2,126}?\.(?:\s|$)/u)?.[0];
  return sentence?.trim() ?? (text.length <= 126 ? text : '');
}

export function voiceConfirmationAllowed(text: string): boolean {
  // In manual mode, only short inspection requests accept a spoken confirmation.
  return text.length <= 240 &&
    /^(?:请|帮我|麻烦|请帮我|能否|你|能不能|只)*(?:看|查|读|列出|总结|解释|分析|检查|review\b|read\b|inspect\b|show\b|check\b|list\b|explain\b)/i.test(text) &&
    !/(发|删|密|上[线传]|付款|买|转账|部署|授权|运行|执行|改|写|重启|提交|合并|安装|清|关机|停|移|推送|key|token|secret|password|send|delete|remove|edit|write|change|publish|deploy|exec|restart|install|push|merge|pay|sudo|[;；\n&|])/i.test(text);
}

// Only replace the redundant task status or a review prompt. Keep receipts,
// errors and the reason a submission is held visible in the original caption.
export function callHint(view: LiveView, canConfirm: boolean, steerable: boolean) {
  if (view.stopTarget) return 'call.stopReview';
  if (view.retake === 'active') return 'call.retakeHint';
  if (view.input !== 'listening') return;
  if (view.pending) {
    if (view.retake === 'failed' && !view.muted) return 'call.retakeFailed';
    if (!canConfirm) return view.realtime ? 'call.grokHeld' : undefined;
    if (view.sendAt) return steerable ? 'call.willAppend' :
      view.followUp !== undefined && !view.task?.terminal ? 'call.willQueue' : 'call.willSend';
    if (view.muted) return 'call.mutedReview';
    // A voice command that interrupts playback cannot confirm a submission.
    if (view.realtime || view.output !== 'idle' || !voiceConfirmationAllowed(view.pending)) return 'call.tapHint';
    return 'call.confirmHint';
  }
  if (view.task && !view.task.terminal && view.caption === view.task.status) {
    if (view.muted) return 'call.mutedProgress';
    if (view.output !== 'idle') return 'call.turnHint';
    return steerable ? 'call.activeHint' : 'call.checkHint';
  }
}
