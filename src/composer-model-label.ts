// 输入框底部那行「当前会话的模型与思考档位」(#4130 / #6159)。
//
// 口径:
// · 模型来自会话上报或同 scope 的受权 config.model_effective；档位仅来自后者。
// · 拿不到就**什么都不显示** —— 绝不拿默认配置、别的节点候选、或模型名里的产物猜;
// · 会话离线时把「离线」标出来,别让人以为这是此刻真实在跑的模型;
// · runtime 已经在 model 字符串里(如 `opencode:xxx`)就不重复前缀;
// · 底部模型胶囊只剥已识别的首段 `provider/`（如 `openai/gpt-6.3-astra` → `gpt-6.3-astra`），
//   保留后续路径、版本与后缀；全名保留给面板、读屏与提交。
// 纯逻辑,不 import react-native,ck 测试直接 import。

import { t } from './i18n';

export interface ComposerModelInput {
  model?: string | null;
  runtime?: string | null;
  /** hub 会话行的 status;'offline' 时标注。其它值不标注(不臆造「在线」字样)。 */
  status?: string | null;
  /** Effective config readback only. undefined=unknown; null=explicit default. */
  modelVariant?: string | null;
}

export interface ComposerModelSnapshot {
  scope: object;
  value: ComposerModelInput;
  expiresAt: number;
}

/** 已识别的常见 Provider 首段；底部短名胶囊只剥命中此表（或节点目录声明）的首段 `provider/`。 */
export const KNOWN_MODEL_PROVIDERS: ReadonlySet<string> = new Set([
  'openai', 'anthropic', 'google', 'deepseek', 'xai', 'mistral', 'meta', 'cohere', 'groq',
  'openrouter', 'github-copilot', 'copilot', 'azure', 'amazon-bedrock', 'bedrock', 'vertex',
  'google-vertex', 'together', 'togetherai', 'fireworks', 'perplexity', 'ollama', 'lmstudio',
  'qwen', 'dashscope', 'moonshot', 'kimi', 'zhipu', 'glm', 'minimax', 'baidu', 'volcengine',
  'ark', 'doubao', 'baichuan', 'yi', 'siliconflow', 'opencode', 'opencode-zen', 'antigravity',
  'claude', 'codex', 'gemini', 'grok', 'tianma', 'zai', 'cerebras', 'sambanova', 'nvidia',
  'huggingface', 'cloudflare', 'venice', 'chutes', 'baseten', 'deepinfra', 'replicate',
  'novita', 'alibaba', 'tencent', 'bytedance', 'stepfun', '01ai',
]);

/**
 * 底部胶囊可读短名（#6159）：只剥已识别的首段 `provider/`，保留后续路径/版本/后缀；
 * 未识别前缀原样保留；全名继续用于面板、读屏及提交。
 */
export function composerModelShortLabel(
  model: string | null | undefined,
  knownProviders?: ReadonlySet<string>,
): string {
  const m = typeof model === 'string' ? model.trim() : '';
  if (!m) return '';
  const slash = m.indexOf('/');
  if (slash <= 0 || slash === m.length - 1) return m;
  const head = m.slice(0, slash).toLowerCase();
  const recognized = KNOWN_MODEL_PROVIDERS.has(head) || (!!knownProviders && knownProviders.has(head));
  return recognized ? m.slice(slash + 1) : m;
}

/** A render-scope object is never reused across account/chat transitions.
 * Check age during render too: mobile/background timers may be suspended. */
export function activeComposerModelValue(snapshot: ComposerModelSnapshot | null, scope: object, now = Date.now()): ComposerModelInput | null {
  if (!snapshot || snapshot.scope !== scope || !Number.isFinite(snapshot.expiresAt) || now >= snapshot.expiresAt) return null;
  return snapshot.value;
}

export function readComposerModelSnapshot(snapshot: ComposerModelSnapshot | null, scope: object, now = Date.now()): string | null {
  const value = activeComposerModelValue(snapshot, scope, now);
  return value ? composerModelLabel(value) : null;
}

const KNOWN_VARIANT_I18N: Readonly<Record<string, string>> = {
  none: 'chat.variantLevel.none',
  low: 'chat.variantLevel.low',
  medium: 'chat.variantLevel.medium',
  high: 'chat.variantLevel.high',
  xhigh: 'chat.variantLevel.xhigh',
  max: 'chat.variantLevel.max',
};

/**
 * 思考档位的规范可读值（#6159）：
 * - null → 默认；none→无、low→低、medium→中、high→高、xhigh→超高、max→极高；
 * - 未知枚举保留原词（绝不推断为默认或无）；undefined → 未知。
 */
export function composerVariantValueLabel(variant: string | null | undefined): string {
  if (variant === undefined) return t('chat.variantUnknownShort');
  if (variant === null) return t('chat.variantLevel.default');
  const trimmed = variant.trim();
  if (!trimmed) return t('chat.variantUnknownShort');
  const key = KNOWN_VARIANT_I18N[trimmed.toLowerCase()];
  return key ? t(key) : trimmed;
}

/** 档位选项行的主/副文案：中文主词 + 英文原值/默认说明；未知枚举不重复副词。 */
export function composerVariantOptionMeta(value: string | null): { primary: string; secondary: string | null } {
  if (value === null) {
    return { primary: t('chat.variantLevel.default'), secondary: t('chat.variantLevel.defaultSub') };
  }
  const trimmed = value.trim();
  const key = KNOWN_VARIANT_I18N[trimmed.toLowerCase()];
  if (key) {
    return { primary: t(key), secondary: trimmed };
  }
  return { primary: trimmed, secondary: null };
}

/** 底部「思考 · …」胶囊的完整显式状态。 */
export type ComposerVariantPillState =
  | { kind: 'loading' }
  | { kind: 'value'; value: string | null; readOnly?: boolean; stale?: boolean; pending?: boolean }
  | { kind: 'unfetched' }
  | { kind: 'unavailable' };

/** 底部胶囊固定前缀「思考 · 」文案（#6159）。 */
export function composerVariantPillText(state: ComposerVariantPillState): string {
  switch (state.kind) {
    case 'loading':
      return t('chat.variantPill.prefix', { value: t('chat.variantPill.loading') });
    case 'unfetched':
      return t('chat.variantPill.prefix', { value: t('chat.variantPill.unfetched') });
    case 'unavailable':
      return t('chat.variantPill.prefix', { value: t('chat.variantPill.unavailable') });
    case 'value':
      return t('chat.variantPill.prefix', { value: composerVariantValueLabel(state.value) });
  }
}

/** 明确不支持（unavailable）时不展示下拉箭头。 */
export function composerVariantPillHasChevron(state: ComposerVariantPillState): boolean {
  return state.kind !== 'unavailable';
}

/** 底部思考档位胶囊的无障碍读屏文案（包含只读/待确认/上次读取/未获取等完整语义）。 */
export function composerVariantPillA11y(state: ComposerVariantPillState): string {
  switch (state.kind) {
    case 'loading': return t('chat.variantA11y.loading');
    case 'unfetched': return t('chat.variantA11y.unfetched');
    case 'unavailable': return t('chat.variantA11y.unavailable');
    case 'value': {
      const value = composerVariantValueLabel(state.value);
      if (state.pending) return t('chat.variantA11y.pending', { value });
      if (state.readOnly) return t('chat.variantA11y.readOnly', { value });
      if (state.stale) return t('chat.variantA11y.stale', { value });
      return t('chat.modelPicker.variantA11y', { value });
    }
  }
}

/** Footer variant control: undefined = unknown, null = explicit default, string = selected. */
export function composerVariantLabel(variant: string | null | undefined): string {
  if (variant === undefined) return t('chat.variantUnknownShort');
  if (variant === null) return t('chat.variantDefaultShort');
  return variant;
}

/** Footer variant pill text (convenience wrapper over `composerVariantPillText`). */
export function composerVariantPillLabel(variant: string | null | undefined): string {
  if (variant === undefined) return composerVariantPillText({ kind: 'unfetched' });
  return composerVariantPillText({ kind: 'value', value: variant });
}

const INDEPENDENT_VARIANT_RUNTIMES = new Set(['opencode-cli', 'opencode-sdk', 'opencode']);

/** 输入框底部是否展示独立的「思考档位」按钮。
 *  只有 OpenCode V2 支持独立 modelVariant；antigravity-sdk / antigravity-acp 的思维档位已编码在
 *  模型 ID 中（如 gemini-4-neon-high / -xhigh / -medium / -low），grok-build-acp、claude-code、
 *  codex-sdk 等也无独立档位控件。若已明确读回 modelVariant（含 null=默认），始终展示。 */
export function composerShowsVariantControl(input: {
  runtime?: string | null;
  agent?: string | null;
  generation?: string | null;
  variant?: string | null;
}): boolean {
  if (input.variant !== undefined) return true;
  if (input.generation === 'v1') return false;
  const rt = typeof input.runtime === 'string' ? input.runtime.trim().toLowerCase() : '';
  if (rt) return INDEPENDENT_VARIANT_RUNTIMES.has(rt);
  const ag = typeof input.agent === 'string' ? input.agent.trim().toLowerCase() : '';
  return ag.includes('opencode');
}

/** Left/right inset of the mobile model row so its pills line up with the text box, not the buttons beside it. */
export function composerModelRowInset(hasLeftCol: boolean, controlSize: number, rowPad: number, gap: number): { left: number; right: number } {
  return { left: rowPad + (hasLeftCol ? controlSize + gap : 0), right: rowPad + controlSize + gap };
}

/** Never combine a config variant with the independently cached status model. */
export function readEffectiveComposerModel(snapshot: ComposerModelSnapshot | null, scope: object, reported: ComposerModelSnapshot | null, reportedScope: object, now = Date.now()): string | null {
  if (!snapshot || snapshot.scope !== scope || !Number.isFinite(snapshot.expiresAt) || now >= snapshot.expiresAt) return null;
  const offline = reported?.scope === reportedScope && now < reported.expiresAt && reported.value.status === 'offline';
  return composerModelLabel({ ...snapshot.value, status: offline ? 'offline' : snapshot.value.status });
}

/** Only accept an unambiguous full-status row from the selected network. */
export function reportedComposerModel(rows: ReadonlyArray<{ alias: string; network_id?: string | null; model?: string | null; runtime?: string | null; status?: string | null }>, networkId: string | undefined, alias: string): ComposerModelInput | null {
  if (!networkId) return null;
  const matching = rows.filter(row => row.alias === alias && row.network_id === networkId);
  if (matching.length !== 1 || !matching[0].model?.trim()) return null;
  return { model: matching[0].model, runtime: matching[0].runtime, status: matching[0].status };
}

export function composerModelLabel(input: ComposerModelInput): string | null {
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  if (!model) return null;
  const runtime = typeof input.runtime === 'string' ? input.runtime.trim() : '';
  const withRuntime = runtime && !model.toLowerCase().includes(runtime.toLowerCase()) ? `${runtime} · ${model}` : model;
  const withVariant = withRuntime + t('chat.variantSuffix', { value: input.modelVariant === undefined ? t('chat.variantUnknownShort') : input.modelVariant === null ? t('chat.variantDefaultShort') : input.modelVariant });
  return input.status === 'offline' ? `${withVariant} · 离线` : withVariant;
}
