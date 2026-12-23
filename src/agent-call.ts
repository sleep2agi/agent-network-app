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
export function callEntryLayout(desktop: boolean, popout: boolean, width: number, gap: number, labelWidth: number, show = true) {
  if (!show) return { labeled: false, button: 0, remaining: Math.max(1, width) };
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

const SPOKEN_MAX_CHARS = 200;
const SPOKEN_MAX_SENTENCES = 3;
const SPOKEN_LEAD_TAG_RE = /^\[[^\]]+\](?:\s|\()/;
const SPOKEN_TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{0,}:?\s*\|?\s*$/;
const SPOKEN_SECRET_RE = new RegExp(
  [
    '\\bsk-[A-Za-z0-9_-]{12,}',
    '\\b(?:utok|ntok|ghp|gho|ghu|ghs|ghr|github_pat|xoxb|xoxp|xoxa|AKIA|AIza|glpat)_[A-Za-z0-9_-]{6,}',
    '\\b(?:utok|ntok|ghp|gho|ghu|ghs|ghr|xoxb|xoxp|xoxa|AKIA|AIza|glpat)[A-Za-z0-9_-]{8,}',
    '\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}',
    '\\bBearer\\s+[A-Za-z0-9._~+/=-]{8,}',
    '[A-Za-z0-9_+/=]{28,}',
    '\\b(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|auth[_ -]?token|client[_ -]?secret|private[_ -]?key|session[_ -]?id|secret|password|passwd|cookie|authorization|token)\\s*(?:[:=]|is\\b)\\s*\\S+',
    '\\b(?:my\\s+secret|private\\s+key|password\\s+(?:is|below|above))\\b',
    '(?:凭据|口令|密钥|密码|验证码|私钥|令牌)\\s*(?:[:=：]|是|为|在|\\d)',
    '(?:身份证|银行卡)\\s*(?:号|[:=：]|是|为|\\d)',
    '\\b\\d{15,19}\\b',
    '(?:确认发送|确认发出|confirm\\s+send)',
  ].join('|'),
  'i',
);
const SPOKEN_LINK_STUB_RE = /^(?:请|详情|更多|详见|参考|查看|打开|点击|见|链接|地址|来源|see|check|open|visit|link|url|details?)+[\s:：,，。!！?？]*$/i;
const SPOKEN_TRAILING_LINK_LEAD_RE = /[，,、\s]*(?:详情|更多|地址|链接)?(?:请)?(?:查看|见|参考|打开|点击)\s*[:：]?\s*$/;

function cleanSpokenLine(rawLine: string): string {
  if (SPOKEN_TABLE_SEP_RE.test(rawLine)) return '';
  let line = rawLine.trim();
  if (!line || /^#{1,6}\s+/.test(line)) return '';
  line = line.replace(/^(?:>\s*|[-*+]\s+|\d+[.)]\s+)/, '');
  line = line.replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.|\/)[^)]*\)/gi, '$1');
  line = line.replace(/`([^`]*)`/g, (_, code: string) => {
    const c = code.trim();
    if (!c || /^(?:https?:|www\.|\/|\.?\/|--)/.test(c) || /:\/\/|(?:\b(?:api[_-]?key|token|secret|password)\s*=)/i.test(c)) return ' ';
    return c;
  });
  line = line.replace(/\b(?:https?:\/\/|www\.|file:\/\/)\S+/gi, ' ');
  line = line.replace(/(?:^|(?<=\s))\/(?:api|v\d+|Users|home|var|etc|tmp|opt)(?:\/\S*)?/g, ' ');
  line = line.replace(/\*\*|__|~~|[|]/g, ' ');
  line = line.replace(/\s+/g, ' ').trim();
  if (!line || SPOKEN_LINK_STUB_RE.test(line)) return '';
  line = line.replace(SPOKEN_TRAILING_LINK_LEAD_RE, '').trim();
  return line;
}

function splitSpokenSentences(line: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const isCjkEnd = ch === '。' || ch === '！' || ch === '？' || ch === '!' || ch === '?';
    const isAsciiDot = ch === '.' && (i === line.length - 1 || /\s/.test(line[i + 1])) &&
      !(i > 0 && /\d/.test(line[i - 1]) && i + 1 < line.length && /\d/.test(line[i + 1]));
    if (isCjkEnd || isAsciiDot) {
      const part = line.slice(start, i + 1).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const rest = line.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

// Strip code blocks, URLs, API paths and Markdown markers, drop sensitive/anti-loop
// sentences, and extract the first 1–3 natural human sentences (<= 200 chars).
export function spokenSummary(raw: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || SPOKEN_LEAD_TAG_RE.test(trimmed)) return '';
  const stripped = trimmed
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, '\n');
  const picked: string[] = [];
  let total = 0;
  for (const rawLine of stripped.split(/\r?\n/)) {
    const line = cleanSpokenLine(rawLine);
    if (!line) continue;
    for (const part of splitSpokenSentences(line)) {
      if (part.length < 2 || SPOKEN_LINK_STUB_RE.test(part) || SPOKEN_SECRET_RE.test(part)) continue;
      const sep = picked.length > 0 && /[A-Za-z0-9]$/.test(picked[picked.length - 1]) && /^[A-Za-z0-9]/.test(part) ? ' ' : '';
      if (picked.length === 0 && part.length > SPOKEN_MAX_CHARS) {
        return part.slice(0, SPOKEN_MAX_CHARS - 1).trimEnd() + '…';
      }
      if (total + sep.length + part.length > SPOKEN_MAX_CHARS) break;
      picked.push(sep + part);
      total += sep.length + part.length;
      if (picked.length >= SPOKEN_MAX_SENTENCES) break;
    }
    if (picked.length >= SPOKEN_MAX_SENTENCES || total >= SPOKEN_MAX_CHARS) break;
  }
  return picked.join('').trim();
}

export function voiceConfirmationAllowed(text: string): boolean {
  // In manual mode, only short inspection requests accept a spoken confirmation.
  return text.length <= 240 &&
    /^(?:请|帮我|麻烦|请帮我|能否|你|能不能|只)*(?:看|查|读|列出|总结|解释|分析|检查|review\b|read\b|inspect\b|show\b|check\b|list\b|explain\b)/i.test(text) &&
    !/(发|删|密|上[线传]|付款|买|转账|部署|授权|运行|执行|改|写|重启|提交|合并|安装|清|关机|停|移|推送|key|token|secret|password|send|delete|remove|edit|write|change|publish|deploy|exec|restart|install|push|merge|pay|sudo|[;；\n&|])/i.test(text);
}

// Hide secondary actions only. A pending decision or an error needs the full panel.
export function canSummarizeCall(view: LiveView): boolean {
  return !view.heard && !view.pending && !view.stopTarget && !view.retake &&
    !view.playbackFailed && !view.uncertain && view.input !== 'sending';
}

export type CallSendMode = 'legacy' | 'manual' | 'realtime' | 'auto';

export function callSendMode({ canSend, canRealtime, manual }: {
  canSend: boolean;
  canRealtime?: boolean;
  manual: boolean;
}): CallSendMode {
  if (!canSend) return 'legacy';
  if (manual) return 'manual';
  return canRealtime ? 'realtime' : 'auto';
}

export function callAboutKey(opts: {
  canSend: boolean;
  canRealtime?: boolean;
  manual: boolean;
  compact?: boolean;
}): string {
  switch (callSendMode(opts)) {
    case 'legacy': return 'call.legacy';
    case 'manual': return opts.compact ? 'call.aboutManualShort' : 'call.aboutManual';
    case 'realtime': return opts.compact ? 'call.aboutRealtimeShort' : 'call.aboutRealtime';
    case 'auto': return opts.compact ? 'call.aboutShort' : 'call.about';
  }
}

export function callWelcomeKey(opts: {
  canSend: boolean;
  canRealtime?: boolean;
  manual: boolean;
}): string {
  switch (callSendMode(opts)) {
    case 'legacy': return 'call.welcomeLegacy';
    case 'manual': return 'call.welcomeManual';
    case 'realtime': return 'call.welcomeRealtime';
    case 'auto': return 'call.welcome';
  }
}

// Only replace the redundant task status or a review prompt. Keep receipts,
// errors and the reason a submission is held visible in the original caption.
export function callHint(view: LiveView, canConfirm: boolean, steerable: boolean) {
  if (view.stopTarget) return 'call.stopReview';
  if (view.retake === 'active') return view.pushToTalk ? 'call.holdHint' : 'call.retakeHint';
  if (view.input !== 'listening') return;
  if (view.pending) {
    if (view.retake === 'failed' && !view.muted) return 'call.retakeFailed';
    if (!canConfirm) return view.realtime ? 'call.grokHeld' : undefined;
    if (view.sendAt) return steerable ? 'call.willAppend' :
      view.followUp !== undefined && !view.task?.terminal ? 'call.willQueue' : 'call.willSend';
    if (view.muted) return 'call.mutedReview';
    // A voice command that interrupts playback cannot confirm a submission.
    if (view.pushToTalk || view.realtime || view.output !== 'idle' || !voiceConfirmationAllowed(view.pending)) return 'call.tapHint';
    return 'call.confirmHint';
  }
  if (view.pushToTalk) return;
  if (view.task && !view.task.terminal && view.caption === view.task.status) {
    if (view.muted) return 'call.mutedProgress';
    if (view.output !== 'idle') return 'call.turnHint';
    return steerable ? 'call.activeHint' : 'call.checkHint';
  }
}
