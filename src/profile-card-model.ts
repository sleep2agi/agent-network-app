// 数字员工「飞书风格个人名片」视图模型（#6140）。
//
// 契约来源：通信鸽 2026-12-12 同步的 Hub 最终 JSON（#6140 评论 #87774，与 通信Dash欧 2817a340 一致）。
//    GET /api/nodes/:node_id/profile-card   （node_id 或 alias 均可）
//
// 设计要点（客户端侧）：
// 1) **双输入**：既能吃上面这份契约，也能吃「老 Hub 0.9.3 只有 /api/nodes」的降级输入；
//    接口未上线的环境不应让整张名片不可用（实测 0.9.3 返回 404）。
// 2) **平滑降级**：404 / has_managed_profile=false / 字段缺失 → 展示基础名片，
//    受管区块（OKR、职责、绩效）**不渲染、不留空标题、不报错**。
// 3) 纯逻辑，不引 react-native，便于单测（含桌面 Popover 锚定几何计算）。
//
// 一期范围：**不含「运行底座」行**（admin 明确「运行底座可以先不用」）；asset_id 仅在非空时展示「绑定资产」。

export type ProfileSource = 'snapshot' | 'rules_cache' | 'rules_live' | 'none';
export type ProfileCategory = 'DE' | 'ME' | 'TR' | 'SYS';

export interface ProfileCardAnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProfileOkr {
  id: string;
  text: string;
}

export interface ProfileDimension {
  name: string;
  weight?: number;
  score?: number;
}

export interface ProfileGovernance {
  rev?: string | number | null;
  employee_id?: string | null;
  standard_name?: string | null;
  category?: ProfileCategory | string | null;
  category_label?: string | null;
  grade?: string | null;
  grade_line?: string | null;
  asset_id?: string | null;
  human_sponsor?: string | null;
  supervisor_emp_id?: string | null;
  supervisor_alias?: string | null;
  supervisor_node_id?: string | null;
  mission?: string | null;
  dos?: string[] | null;
  donts?: string[] | null;
  contract?: string | null;
  redline?: string | null;
  okrs?: ProfileOkr[] | null;
}

export interface ProfilePerformance {
  period?: string | null;
  score?: number | null;
  tier?: string | null;
  fpy?: number | string | null;
  dimensions?: ProfileDimension[] | null;
  audit_summary?: string | null;
  weekly_review_patch?: string | null;
  updated_at?: string | null;
}

/** 契约原文（宽松类型：字段缺失/为 null 都要能进来）。 */
export interface ProfileCardResponse {
  ok?: boolean;
  node_id?: string | null;
  alias?: string | null;
  status?: string | null;
  avatar_url?: string | null;
  department_id?: string | null;
  /** 契约未定死形态：可能是 "TMAI-知识库团队（样板间）"、"A / B / C"、["A","B","C"] 或 null。 */
  department_path?: string | string[] | null;
  has_managed_profile?: boolean;
  profile_source?: ProfileSource | string | null;
  governance?: ProfileGovernance | null;
  performance?: ProfilePerformance | null;
  raw_rules_available?: boolean;
}

export interface ProfileCardFallback {
  alias?: string | null;
  nodeId?: string | null;
  status?: string | null;
  avatarUrl?: string | null;
}

export type ProfileDegradedReason = 'no_profile' | 'not_found' | 'no_governance';

export interface ProfileSupervisor {
  /** 展示用主标签（保留兼容：有工号用工号，否则用别名）。 */
  label: string;
  /** 飞书名片直属上级蓝链优先展示的岗位名（有 alias 用 alias，否则回退 empId）。 */
  displayName: string;
  empId?: string;
  alias?: string;
  nodeId?: string;
  /** 只有在有 alias 或 node_id 时才可点击跳转上级名片。 */
  clickable: boolean;
}

export interface ProfilePerformanceView {
  tier: string;
  score: number | null;
  period?: string;
  /** 折叠态通用徽章，例如 "A · 92"。 */
  badge: string;
  fpy: number | null;
  /** 兼容 "92%" 字符串或 0.92 / 92 数字格式的一次通过率展示文案。 */
  fpyLabel?: string;
  dimensions: ProfileDimension[];
  auditSummary?: string;
  weeklyReviewPatch?: string;
  updatedAt?: string;
}

export interface ProfileCardView {
  /** managed = 有受管块；basic = 基础名片（降级）。 */
  kind: 'managed' | 'basic';
  nodeId?: string;
  alias: string;
  status?: string;
  avatarUrl?: string;
  profileSource: ProfileSource;
  departmentId?: string;
  /** 部门完整路径（面包屑逐段）。 */
  departmentPath: string[];
  /** 飞书风格部门完整路径文案（如 `TMAI-知识库团队（样板间）-产品设计组`）。 */
  departmentDisplay?: string;
  standardName?: string;
  category?: string;
  categoryLabel?: string;
  /** Header 副标职级（如 `D4 团队负责人`、`D3 组负责人`）。 */
  grade?: string;
  /** KV 编制职级行第二胶囊（如 `L4 全局调度与汇报`、`L3 需求规划与验收`）。 */
  gradeLine?: string;
  employeeId?: string;
  /** 绑定资产号（仅非空时展示；一期不展示运行底座）。 */
  assetId?: string;
  humanSponsor?: string;
  supervisor?: ProfileSupervisor;
  mission?: string;
  dos: string[];
  donts: string[];
  contract?: string;
  redline?: string;
  okrs: ProfileOkr[];
  performance: ProfilePerformanceView | null;
  rawRulesAvailable: boolean;
  /** 默认折叠的三块（组件据此决定展开态）。 */
  collapsed: { okrs: true; duties: true; performanceDetails: true };
  degraded: boolean;
  degradedReason?: ProfileDegradedReason;
}

const SOURCES: ProfileSource[] = ['snapshot', 'rules_cache', 'rules_live', 'none'];

function str(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t ? t : undefined;
}

function strList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
}

/** department_path 可能是字符串、字符串数组或 null → 统一成逐段数组。 */
export function departmentTrail(path: unknown): string[] {
  if (Array.isArray(path)) return path.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  if (typeof path !== 'string') return [];
  // 兼容 "A / B / C"、"A>B>C"、"A · B" 三种常见分隔
  return path
    .split(/\s*(?:\/|>|·|›)\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function formatDepartmentDisplay(rawPath: unknown, trail: string[]): string | undefined {
  if (typeof rawPath === 'string') {
    const trimmed = rawPath.trim();
    if (!trimmed) return undefined;
    // 如果 Hub 已经给了飞书格式 "TMAI-知识库团队（样板间）-产品设计组"，原样保留；
    // 如果是 "A / B / C" 或 "A>B>C" 则拼成飞书连字符风格。
    if (trail.length > 1) return trail.join('-');
    return trimmed;
  }
  return trail.length ? trail.join('-') : undefined;
}

function normalizeSource(v: unknown): ProfileSource {
  return (SOURCES as string[]).includes(String(v)) ? (String(v) as ProfileSource) : 'none';
}

/** 在线态判定：online / idle / working / active / running / busy 均为在线绿，offline 或未知为灰。 */
export function isProfileOnlineStatus(status?: string | null): boolean {
  const s = (status ?? '').trim().toLowerCase();
  return s === 'online' || s === 'idle' || s === 'working' || s === 'active' || s === 'running' || s === 'busy';
}

export function supervisorOf(g: ProfileGovernance | null | undefined): ProfileSupervisor | undefined {
  if (!g) return undefined;
  const alias = str(g.supervisor_alias);
  const nodeId = str(g.supervisor_node_id);
  const empId = str(g.supervisor_emp_id);
  if (!alias && !nodeId && !empId) return undefined;
  return {
    label: empId ?? alias ?? '—',
    displayName: alias ?? empId ?? '—',
    empId,
    alias,
    nodeId,
    clickable: Boolean(alias || nodeId),
  };
}

/** 折叠态徽章：优先 "tier · score"，缺一就只显示有的那个。 */
export function performanceBadge(p: ProfilePerformance | null | undefined): string {
  if (!p) return '';
  const tier = str(p.tier);
  const score = typeof p.score === 'number' && Number.isFinite(p.score) ? p.score : null;
  if (tier && score !== null) return `${tier} · ${score}`;
  if (tier) return tier;
  if (score !== null) return String(score);
  return '';
}

function parseFpy(raw: unknown): { fpy: number | null; fpyLabel?: string } {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const pct = raw <= 1 ? Math.round(raw * 100) : Math.round(raw);
    return { fpy: raw, fpyLabel: `${pct}%` };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { fpy: null };
    const m = /^(\d+(?:\.\d+)?)\s*%?$/.exec(trimmed);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) {
        const ratio = trimmed.includes('%') || n > 1 ? n / 100 : n;
        return { fpy: ratio, fpyLabel: trimmed.includes('%') ? trimmed : `${Math.round(ratio * 100)}%` };
      }
    }
    return { fpy: null, fpyLabel: trimmed };
  }
  return { fpy: null };
}

/** 权重既可能是 35（百分数）也可能是 0.35（小数），统一格式成 "35%"。 */
export function formatDimensionWeight(weight?: number): string | null {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) return null;
  const pct = weight <= 1 ? Math.round(weight * 100) : Math.round(weight);
  return `${pct}%`;
}

export function performanceView(p: ProfilePerformance | null | undefined): ProfilePerformanceView | null {
  if (!p) return null;
  const badge = performanceBadge(p);
  const dimensions = Array.isArray(p.dimensions) ? p.dimensions.filter((d) => d && (d.name || typeof d.score === 'number')) : [];
  // 连徽章都拼不出来、也没有任何维度 → 视为没有可展示的绩效（不渲染空徽章）
  if (!badge && dimensions.length === 0) return null;
  const { fpy, fpyLabel } = parseFpy(p.fpy);
  return {
    tier: str(p.tier) ?? '',
    score: typeof p.score === 'number' && Number.isFinite(p.score) ? p.score : null,
    period: str(p.period),
    badge: badge || '—',
    fpy,
    fpyLabel,
    dimensions,
    auditSummary: str(p.audit_summary),
    weeklyReviewPatch: str(p.weekly_review_patch),
    updatedAt: str(p.updated_at),
  };
}

function baseView(alias: string, fb?: ProfileCardFallback): ProfileCardView {
  return {
    kind: 'basic',
    nodeId: fb?.nodeId ?? undefined,
    alias,
    status: fb?.status ?? undefined,
    avatarUrl: fb?.avatarUrl ?? undefined,
    profileSource: 'none',
    departmentPath: [],
    dos: [],
    donts: [],
    okrs: [],
    performance: null,
    rawRulesAvailable: false,
    collapsed: { okrs: true, duties: true, performanceDetails: true },
    degraded: true,
  };
}

/** 404 / 网络失败 / 老 Hub 无接口：基础名片。 */
export function degradedProfileCard(reason: ProfileDegradedReason, fb?: ProfileCardFallback): ProfileCardView {
  return { ...baseView(str(fb?.alias) ?? '', fb), degradedReason: reason };
}

/**
 * 主入口：把契约响应（或老 Hub 的降级输入）转成视图模型。
 * 永不抛错：任何字段异常都退化为基础名片。
 */
export function parseProfileCard(raw: unknown, fb?: ProfileCardFallback): ProfileCardView {
  if (!raw || typeof raw !== 'object') return degradedProfileCard('no_profile', fb);
  const r = raw as ProfileCardResponse;

  const alias = str(r.alias) ?? str(fb?.alias) ?? '';
  const base = baseView(alias, fb);
  base.nodeId = str(r.node_id) ?? fb?.nodeId ?? undefined;
  base.status = str(r.status) ?? fb?.status ?? undefined;
  base.avatarUrl = str(r.avatar_url) ?? fb?.avatarUrl ?? undefined;
  base.profileSource = normalizeSource(r.profile_source);
  base.departmentId = str(r.department_id);
  base.departmentPath = departmentTrail(r.department_path);
  base.departmentDisplay = formatDepartmentDisplay(r.department_path, base.departmentPath);
  base.rawRulesAvailable = r.raw_rules_available === true;

  const g = r.governance && typeof r.governance === 'object' ? r.governance : null;
  const managed = r.has_managed_profile === true && g !== null;

  if (!managed) {
    // 受管块缺失：保留基础信息（头像/部门/在线态），不渲染 OKR/职责/绩效
    base.degraded = true;
    base.degradedReason = g === null ? 'no_profile' : 'no_governance';
    return base;
  }

  const category = str(g!.category)?.toUpperCase();
  const assetId = str(g!.asset_id);

  const view: ProfileCardView = {
    ...base,
    kind: 'managed',
    standardName: str(g!.standard_name),
    category,
    categoryLabel: str(g!.category_label),
    grade: str(g!.grade),
    gradeLine: str(g!.grade_line) ?? str(g!.grade),
    employeeId: str(g!.employee_id),
    assetId,
    humanSponsor: str(g!.human_sponsor),
    supervisor: supervisorOf(g),
    mission: str(g!.mission),
    dos: strList(g!.dos),
    donts: strList(g!.donts),
    contract: str(g!.contract),
    redline: str(g!.redline),
    okrs: Array.isArray(g!.okrs)
      ? g!.okrs
          .filter((o) => o && (str(o.text) || str(o.id)))
          .map((o) => ({ id: str(o.id) ?? '', text: str(o.text) ?? '' }))
      : [],
    performance: performanceView(r.performance),
    degraded: false,
  };
  return view;
}

/** 是否有职责区块可渲染（全空则不渲染该折叠区，避免空标题）。 */
export function hasDuties(v: ProfileCardView): boolean {
  return Boolean(v.mission || v.dos.length || v.donts.length || v.contract || v.redline);
}

/** 绩效详情是否可展开（徽章之外还有明细才给展开箭头）。 */
export function hasPerformanceDetails(v: ProfileCardView): boolean {
  const p = v.performance;
  if (!p) return false;
  return (
    p.dimensions.length > 0
    || p.fpy !== null
    || Boolean(p.fpyLabel)
    || Boolean(p.auditSummary)
    || Boolean(p.weeklyReviewPatch)
  );
}

/** 构造节点个人链接（与原型 `anet://node/{nodeId}?emp={empId}` 对齐）。 */
export function buildProfileNodeLink(view: Pick<ProfileCardView, 'nodeId' | 'alias' | 'employeeId'>): string {
  const id = encodeURIComponent(view.nodeId || view.alias || 'node');
  return view.employeeId ? `anet://node/${id}?emp=${encodeURIComponent(view.employeeId)}` : `anet://node/${id}`;
}

export interface DesktopPopoverPosition {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  placement: 'right' | 'left' | 'clamped' | 'center';
}

/**
 * 桌面端飞书名片 Popover 锚定算法：
 * - 优先贴在被点头像右侧（gap 10px），右侧空间不足时自动翻到左侧，两侧都窄时夹紧视口内；
 * - 纵向上与头像顶对齐微上移 16px，并保证留出足够展开高度（不溢出视口底边）；
 * - 无 anchorRect 时优雅回退到视口偏中上位置（绝不压黑遮罩）。
 */
export function computeProfilePopoverPosition(input: {
  viewportWidth: number;
  viewportHeight: number;
  anchorRect?: ProfileCardAnchorRect | null;
  cardWidth?: number;
  /** Measured compact / basic card height; full managed profile reserves expansion room instead. */
  cardHeight?: number;
  margin?: number;
  topSafe?: number;
  bottomSafe?: number;
}): DesktopPopoverPosition {
  const measured = (input.cardHeight ?? 0) > 0 && (input.cardWidth ?? 0) > 0;
  const vw = Math.max(measured ? 1 : 320, Math.round(input.viewportWidth || 1280));
  const vh = Math.max(measured ? 1 : 360, Math.round(input.viewportHeight || 800));
  const margin = Math.max(8, input.margin ?? 12);
  const topFloor = Math.max(margin, input.topSafe ?? margin);
  const bottomFloor = Math.max(margin, input.bottomSafe ?? margin);
  const gap = 10;

  const desiredW = input.cardWidth ?? 416;
  const width = measured ? desiredW : Math.min(416, Math.max(320, Math.min(desiredW, vw - margin * 2)));
  const availH = Math.max(260, vh - topFloor - bottomFloor);
  // 留出展开空间：卡片尽量能完整展示折叠态 (~480px) 及多区块展开态 (~680px)
  const targetRoom = measured ? Math.ceil(input.cardHeight!) : Math.min(availH, input.cardHeight || 680);

  const a = input.anchorRect;
  if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y)) {
    const left = Math.max(margin, Math.round((vw - width) / 2));
    const maxHeight = Math.min(availH, Math.round(vh * 0.84));
    const top = Math.max(topFloor, Math.round(topFloor + (availH - Math.min(520, maxHeight)) * 0.32));
    return { left, top, width, maxHeight: Math.max(240, vh - top - bottomFloor), placement: 'center' };
  }

  let left: number;
  let placement: DesktopPopoverPosition['placement'];
  const rightCandidate = Math.round(a.x + Math.max(0, a.width) + gap);
  const leftCandidate = Math.round(a.x - gap - width);

  if (rightCandidate + width <= vw - margin) {
    left = rightCandidate;
    placement = 'right';
  } else if (leftCandidate >= margin) {
    left = leftCandidate;
    placement = 'left';
  } else {
    left = Math.max(margin, Math.min(Math.round(a.x), vw - width - margin));
    placement = 'clamped';
  }

  const idealTop = Math.round(a.y - 16);
  const maxTop = Math.max(topFloor, vh - bottomFloor - targetRoom);
  const top = Math.max(topFloor, Math.min(idealTop, maxTop));
  const maxHeight = Math.min(Math.round(vh * 0.86), Math.max(240, vh - top - bottomFloor));

  return { left, top, width, maxHeight, placement };
}
