// admin 2026-11-24 / #6230 —— 「要密钥弹卡片」的聊天侧纯逻辑（不 import react-native，便于测试）。
//
// Hub 的 request_secret 工具把卡片随回执放进这次对话：tasks.meta_json.reply_secret_request
// = { node_id, key, label?, hint? }（永无值）。这里：
//   · 从任务行读出卡片（读不出就返回 null，按普通回复渲染兜底正文）；
//   · 生成保存后以用户身份发出的那句话（只含名字和目标变量名，不含源名/搜索词/值/写死的重启文案）；
//   · 从后面的消息里认出「已保存」，重开聊天时卡片直接显示已保存（兼容历史「下次启动」文案）；
//   · 提供全量 Hub 保险库目录排序（同名 → 相近 → 其余，去重不截断）、本地搜索与易混名提醒。
import { validSecretInput, validSecretKey } from './scoped-secrets';
import { confusableSecretGroups } from './secret-name-hints';
import { matchVaultKeysForRequest } from './vault-distribution';

export interface ChatSecretRequest {
  nodeId: string;
  key: string;
  label?: string;
  hint?: string;
}

export interface HubVaultCatalogItem {
  key: string;
  description?: string | null;
}

export type VaultCatalogTier = 'exact' | 'suggested' | 'other';

export interface VaultCatalogEntry {
  key: string;
  description?: string;
  tier: VaultCatalogTier;
  /** 同归一化组里的其他原名（仅作核对提醒，绝不合并或改大小写）。 */
  confusableWith?: readonly string[];
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,119}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined);

export function chatSecretRequestFromMeta(metaJson: unknown): ChatSecretRequest | null {
  let meta: unknown = metaJson;
  if (typeof metaJson === 'string') {
    try { meta = JSON.parse(metaJson); } catch { return null; }
  }
  const raw = meta && typeof meta === 'object' ? (meta as Record<string, unknown>).reply_secret_request : null;
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const nodeId = str(r.node_id, 200);
  const key = str(r.key, 120);
  if (!nodeId || !key || !KEY_RE.test(key)) return null;
  const label = str(r.label, 80);
  const hint = str(r.hint, 200);
  return { nodeId, key, ...(label ? { label } : {}), ...(hint ? { hint } : {}) };
}

const SAVED_PREFIX = '🔑 已在卡片里保存';

/** 卡片上显示的名字：去掉 AI 重复写进 label 的变量名（如「更新 GitHub 密钥 (GITHUB_TOKEN)」），无有效名时退回 key。 */
export function secretDisplayName(req: Pick<ChatSecretRequest, 'key' | 'label'>): string {
  const esc = req.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const name = (req.label ?? '').replace(new RegExp(`\\s*[（(]\\s*${esc}\\s*[)）]\\s*`, 'g'), ' ').trim();
  return name || req.key;
}

/** #6230 A：卡片顶部主标题——去重后的可读标题；无有效标题（空或仅剩变量名本身）一律显示「需要密钥」。 */
export function secretCardHeading(req: Pick<ChatSecretRequest, 'key' | 'label'>): string {
  const name = secretDisplayName(req);
  if (!name || name === req.key) return '需要密钥';
  return name;
}

/**
 * 保存并确认生效后以用户身份发出的一句话：
 * - 保留历史前缀 `🔑 已在卡片里保存` 与 `（KEY）` 供 `secretSavedAfter` 识别；
 * - #6230 D：去掉写死的「下次启动」固定重启文案；严禁携带保险库源名、搜索词或明文值。
 */
export function secretSavedMessage(req: Pick<ChatSecretRequest, 'key' | 'label'>): string {
  return `${SAVED_PREFIX}「${secretDisplayName(req)}」（${req.key}），现已可用，请继续。`;
}

/** 这张卡（发于 cardAt）之后，**当前用户自己**发过「已保存 KEY」吗？
 *  只看卡片之后、只看本人：旧的确认不会吞掉后来同名的换钥请求，别人的话也不算（Dash 欧评审 #463）。
 *  同时兼容历史「下次启动…」与新版「现已可用…」确认语。 */
export function secretSavedAfter(
  rows: readonly { content?: string | null; at?: string | null; own: boolean }[],
  key: string,
  cardAt: string | null | undefined,
): boolean {
  const since = cardAt ? Date.parse(cardAt) : NaN;
  for (const r of rows) {
    if (!r.own || !r.content || !r.content.startsWith(SAVED_PREFIX)) continue;
    const hit = /（([A-Za-z_][A-Za-z0-9_]*)）/.exec(r.content);
    if (!hit || hit[1] !== key) continue;
    const at = r.at ? Date.parse(r.at) : NaN;
    // 时间未知（卡片或确认缺时间 / 不可解析）一律**不算**：宁可让人再填一次，也不能把新请求误判成已保存
    // （客户端欧评审 #1712）。刚点保存的那一刻由卡片自己的 phase=saved 保持；本地回显也带真实时间。
    if (!Number.isNaN(since) && !Number.isNaN(at) && at >= since) return true;
  }
  return false;
}

/** #5505 —— 聊天卡片保存密钥的候选作用域：若节点挂在 Daemon 下，先走 Daemon 作用域
 * （与「节点信息 → 密钥」页对齐），失败时再回退到独立节点作用域（node-secrets.json）。 */
export function selectChatSecretScopes(
  networkId: string,
  nodeId: string,
  daemonId?: string | null,
): Array<{ networkId: string; daemonId: string | null; nodeId: string }> {
  const cleanDaemon = typeof daemonId === 'string' && daemonId.trim() ? daemonId.trim() : null;
  const independent = { networkId, daemonId: null, nodeId };
  return cleanDaemon ? [{ networkId, daemonId: cleanDaemon, nodeId }, independent] : [independent];
}

/** #6230 D：非可逆 FNV-1a 指纹，避免把明文 token 写入内存隔离键。 */
function shortTokenFingerprint(token: string | undefined): string {
  const raw = (token ?? '').trim();
  if (!raw) return 'anon';
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** #6230 D：按 Hub / 账号 / 网络 / node_id / 请求卡标识 严格隔离卡片本地状态，绝不含明文凭据。 */
export function chatSecretCardScopeKey(input: {
  serverUrl?: string | null;
  profileId?: string | null;
  token?: string | null;
  networkId?: string | null;
  nodeId?: string | null;
  cardId?: string | null;
}): string {
  const server = (input.serverUrl ?? '').trim().replace(/\/+$/, '');
  const account = (input.profileId ?? '').trim() || shortTokenFingerprint(input.token ?? undefined);
  const net = (input.networkId ?? '').trim();
  const node = (input.nodeId ?? '').trim();
  const card = (input.cardId ?? '').trim();
  return `${server}|${account}|${net}|${node}|${card}`;
}

/** #6230 D：校验手填输入（非空、无 NUL、UTF-8 ≤ 8192 字节，绝不擅改原值）。 */
export function validateManualSecretDraft(key: string, rawValue: string): { ok: true } | { ok: false; reason: string } {
  if (!rawValue || !rawValue.trim()) {
    return { ok: false, reason: '请先粘贴密钥内容。' };
  }
  if (rawValue.includes('\0')) {
    return { ok: false, reason: '密钥内容不能包含空字符，请重新粘贴。' };
  }
  if (new TextEncoder().encode(rawValue).length > 8192) {
    return { ok: false, reason: '密钥内容超过 8KB 上限，请检查后重试。' };
  }
  if (!validSecretInput(key, rawValue)) {
    return { ok: false, reason: '密钥格式无效，请检查后重试。' };
  }
  return { ok: true };
}

/**
 * #6230 C：整理全量合法 Hub 保险库目录（绝不被最多 3 条推荐截断）。
 * - 严格按合法原名校验并去重，不改大小写、不合并易混名；
 * - 排序：精确同名 → 语义相近（全部保留）→ 其余全集（字典序）；
 * - 借助 `confusableSecretGroups` 标注仅差大小写/下划线的易混名提醒。
 */
export function buildVaultCatalogEntries(
  requestKey: string,
  items: readonly HubVaultCatalogItem[],
): VaultCatalogEntry[] {
  const cleanTarget = requestKey.trim();
  const descByKey = new Map<string, string | undefined>();
  for (const item of items ?? []) {
    if (!item || typeof item.key !== 'string' || !validSecretKey(item.key)) continue;
    const rawDesc = typeof item.description === 'string'
      ? item.description.replace(/[\r\n]+/g, ' ').trim().slice(0, 140)
      : '';
    if (!descByKey.has(item.key) || (!descByKey.get(item.key) && rawDesc)) {
      descByKey.set(item.key, rawDesc || undefined);
    }
  }
  const allKeys = [...descByKey.keys()].sort((a, b) => a.localeCompare(b));
  if (allKeys.length === 0) return [];

  const exact = cleanTarget && descByKey.has(cleanTarget) ? cleanTarget : null;
  // Score ALL valid keys by token overlap (never truncating at 3 like matchVaultKeysForRequest),
  // while keeping exact first, then all suggested by descending score, then all remaining keys.
  const STOP_TOKENS = new Set(['API', 'KEY', 'TOKEN', 'SECRET', 'ACCESS', 'PRIVATE', 'PUBLIC', 'AUTH', 'CREDENTIAL', 'CREDENTIALS', 'HUB', 'APP', 'MY', 'DEFAULT', 'PROD', 'DEV']);
  const tokensOf = (k: string): Set<string> => {
    const set = new Set<string>();
    for (const part of k.toUpperCase().split('_')) {
      if (part.length >= 2 && !STOP_TOKENS.has(part)) set.add(part);
    }
    return set;
  };
  const targetTokens = tokensOf(cleanTarget);
  const matchedTop = matchVaultKeysForRequest(cleanTarget, allKeys).suggested;
  const suggestedScores = new Map<string, number>();
  matchedTop.forEach((k, idx) => {
    if (k !== exact) suggestedScores.set(k, 1000 - idx);
  });
  if (targetTokens.size > 0) {
    for (const k of allKeys) {
      if (k === exact || suggestedScores.has(k)) continue;
      let overlap = 0;
      for (const tok of tokensOf(k)) {
        if (targetTokens.has(tok)) overlap += 1;
      }
      if (overlap > 0) suggestedScores.set(k, overlap);
    }
  }

  const confusable = confusableSecretGroups(allKeys);
  const confusableMap = new Map<string, string[]>();
  for (const group of confusable) {
    for (const k of group) {
      confusableMap.set(k, group.filter(other => other !== k));
    }
  }

  const orderedKeys: Array<{ key: string; tier: VaultCatalogTier }> = [];
  if (exact) orderedKeys.push({ key: exact, tier: 'exact' });
  const suggestedList = allKeys
    .filter(k => k !== exact && suggestedScores.has(k))
    .sort((a, b) => (suggestedScores.get(b)! - suggestedScores.get(a)!) || a.localeCompare(b));
  for (const k of suggestedList) orderedKeys.push({ key: k, tier: 'suggested' });
  for (const k of allKeys) {
    if (k === exact || suggestedScores.has(k)) continue;
    orderedKeys.push({ key: k, tier: 'other' });
  }

  return orderedKeys.map(({ key, tier }) => {
    const description = descByKey.get(key);
    const peers = confusableMap.get(key);
    return {
      key,
      ...(description ? { description } : {}),
      tier,
      ...(peers && peers.length > 0 ? { confusableWith: peers } : {}),
    };
  });
}

/** #6230 C：纯本地搜索过滤（覆盖全量目录，绝不上送搜索词；保持同名 → 相近 → 其余排序）。 */
export function filterVaultCatalogEntries(
  entries: readonly VaultCatalogEntry[],
  query: string,
): VaultCatalogEntry[] {
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return [...entries];
  return entries.filter(e =>
    e.key.toLowerCase().includes(q)
    || (e.description ? e.description.toLowerCase().includes(q) : false),
  );
}

/** 保存失败时给人看的话：说清原因和下一步，不出现内部错误码。 */
export function secretSaveErrorText(kind: string): string {
  switch (kind) {
    case 'forbidden': return '无权修改该节点密钥，请联系管理员。';
    case 'unsupported': return '这台节点的 ANet 版本太旧，请升级后再试。';
    case 'vault_mapping_unsupported': return '当前版本暂不支持保险库异名映射，请升级后重试或改用粘贴新密钥。';
    case 'invalid': return '内容不能为空，不能含空字符，且不超过 8KB。';
    case 'vault_key_missing': return '所选密钥已不在保险库中，已刷新目录，请重新选择或改用粘贴新密钥。';
    case 'vault_unavailable': return 'Hub 保险库暂不可用，可改用粘贴新密钥保存。';
    case 'unconfirmed': return '保存结果待确认，请核对节点状态后再决定是否重试。';
    case 'cancelled': return '已取消本次操作，可重新提交。';
    default: return '这台节点暂时没有回应，确认它在线后再试。';
  }
}
