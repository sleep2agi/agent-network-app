/**
 * #6141 (父卡 #6136 PR 3) — 客户端 Git Worktree 纯逻辑模型（零 react-native 依赖）。
 *
 * 与 Hub PR #4181 (`server/src/git-worktree-validate.ts` / `tools.ts`) 及
 * Daemon PR #4179 (`agent-node/src/runtime/git-worktree.ts`) 精确对齐：
 * - 表单序列化：默认关闭时不传 `git_worktree` 字段（100% 向后兼容老 Hub / 老 Daemon）；
 * - 前端前置轻校验：与 Hub 同口径拦截 `-` 开头分支、`..` 穿越、控制字符与非法路径；
 * - 15 种 `git_worktree_*` 结构化错误码中英双语翻译（含 `git_worktree_dirty` 安全保留提示）；
 * - 只读投影解析：合并 `configRead` / `node` / `session` / `config_snapshot` 的 `worktree_*` 元数据。
 */
import { t } from './i18n';
import './i18n-git-worktree';
import type { HubNode, NodeConfigRead, Session } from './api';

export const MAX_WORKTREE_REF_LEN = 200;
export const MAX_WORKTREE_PATH_LEN = 1024;

export interface GitWorktreeSpec {
  enabled: true;
  branch?: string;
  base_branch?: string;
  worktree_path?: string;
}

export interface GitWorktreeFormState {
  enabled: boolean;
  branch: string;
  baseBranch: string;
  worktreePath: string;
}

export const EMPTY_GIT_WORKTREE_FORM: GitWorktreeFormState = {
  enabled: false,
  branch: '',
  baseBranch: '',
  worktreePath: '',
};

export interface WorktreeMetadata {
  branch: string | null;
  baseBranch: string | null;
  sourceRepo: string | null;
}

export const GIT_WORKTREE_ERROR_CODES = [
  'git_worktree_invalid',
  'git_worktree_git_unavailable',
  'git_worktree_not_a_repo',
  'git_worktree_invalid_branch',
  'git_worktree_branch_exists',
  'git_worktree_invalid_base',
  'git_worktree_base_not_found',
  'git_worktree_invalid_path',
  'git_worktree_path_exists',
  'git_worktree_path_inside_repo',
  'git_worktree_add_failed',
  'git_worktree_not_registered',
  'git_worktree_in_use',
  'git_worktree_dirty',
  'git_worktree_remove_failed',
] as const;

export type GitWorktreeErrorCode = (typeof GIT_WORKTREE_ERROR_CODES)[number];

const ERROR_CODE_SET = new Set<string>(GIT_WORKTREE_ERROR_CODES);
const ERROR_CODE_EXTRACT_RE = /\b(git_worktree_[a-z_]+)\b/;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const UNSAFE_REF_CHAR_RE = /[\u0000-\u001f\u007f\s`$;|&<>\\'"?*~^:[\]]/;
const UNSAFE_PATH_CHAR_RE = /[\u0000-\u001f\u007f`$;|&<>'"?*]/;
const TRAVERSAL_SEGMENT_RE = /(?:^|[\\/])\.\.(?:[\\/]|$)/;

export function hasWorktreePathTraversal(rawPath: string): boolean {
  return TRAVERSAL_SEGMENT_RE.test(rawPath);
}

/** 校验可选新分支名；留空返回 null（由 Daemon 自动生成）。 */
export function validateWorktreeBranchInput(raw: string): GitWorktreeErrorCode | null {
  if (CONTROL_CHAR_RE.test(raw)) return 'git_worktree_invalid_branch';
  const branch = raw.trim();
  if (!branch) return null;
  if (branch.length > MAX_WORKTREE_REF_LEN) return 'git_worktree_invalid_branch';
  if (branch.startsWith('-')) return 'git_worktree_invalid_branch';
  if (UNSAFE_REF_CHAR_RE.test(branch)) return 'git_worktree_invalid_branch';
  if (branch.startsWith('/') || branch.endsWith('/') || branch.includes('//')) return 'git_worktree_invalid_branch';
  if (branch.includes('..') || branch.includes('@{') || branch.endsWith('.lock') || branch.endsWith('.')) {
    return 'git_worktree_invalid_branch';
  }
  if (branch === '@' || branch === 'HEAD') return 'git_worktree_invalid_branch';
  for (const seg of branch.split('/')) {
    if (!seg || seg.startsWith('.') || seg.endsWith('.lock')) return 'git_worktree_invalid_branch';
  }
  return null;
}

/** 校验可选基准分支名；留空返回 null（默认当前 HEAD）。 */
export function validateWorktreeBaseBranchInput(raw: string): GitWorktreeErrorCode | null {
  if (CONTROL_CHAR_RE.test(raw)) return 'git_worktree_invalid_base';
  const baseRef = raw.trim();
  if (!baseRef) return null;
  if (baseRef.length > MAX_WORKTREE_REF_LEN) return 'git_worktree_invalid_base';
  if (baseRef.startsWith('-')) return 'git_worktree_invalid_base';
  if (UNSAFE_REF_CHAR_RE.test(baseRef)) return 'git_worktree_invalid_base';
  if (baseRef.startsWith('/') || baseRef.endsWith('/') || baseRef.includes('//')) return 'git_worktree_invalid_base';
  if (baseRef.includes('..') || baseRef.includes('@{')) return 'git_worktree_invalid_base';
  return null;
}

/** 校验可选自定义 Worktree 目标路径；留空返回 null（由 Daemon 自动落源仓外同级目录）。 */
export function validateWorktreePathInput(
  raw: string,
  opts: { allowTilde?: boolean } = {},
): GitWorktreeErrorCode | null {
  const allowTilde = opts.allowTilde ?? true;
  if (CONTROL_CHAR_RE.test(raw)) return 'git_worktree_invalid_path';
  const pathVal = raw.trim();
  if (!pathVal) return null;
  if (pathVal.length > MAX_WORKTREE_PATH_LEN) return 'git_worktree_invalid_path';
  if (UNSAFE_PATH_CHAR_RE.test(pathVal)) return 'git_worktree_invalid_path';
  if (TRAVERSAL_SEGMENT_RE.test(pathVal)) return 'git_worktree_invalid_path';
  const absShape =
    pathVal.startsWith('/')
    || /^[A-Za-z]:[\\/]/.test(pathVal)
    || (allowTilde && (pathVal.startsWith('~/') || pathVal.startsWith('~\\')));
  if (!absShape) return 'git_worktree_invalid_path';
  return null;
}

export interface WorktreeFormValidation {
  branch: GitWorktreeErrorCode | null;
  baseBranch: GitWorktreeErrorCode | null;
  worktreePath: GitWorktreeErrorCode | null;
  workdir: GitWorktreeErrorCode | null;
  hasError: boolean;
}

/** 表单整体前置轻校验：未开启时恒无错。 */
export function validateWorktreeForm(
  form: GitWorktreeFormState,
  workdir?: string | null,
): WorktreeFormValidation {
  if (!form.enabled) {
    return { branch: null, baseBranch: null, worktreePath: null, workdir: null, hasError: false };
  }
  const branch = validateWorktreeBranchInput(form.branch);
  const baseBranch = validateWorktreeBaseBranchInput(form.baseBranch);
  const worktreePath = validateWorktreePathInput(form.worktreePath, { allowTilde: true });
  const wd = typeof workdir === 'string' && workdir.trim() && hasWorktreePathTraversal(workdir.trim())
    ? ('git_worktree_invalid_path' as const)
    : null;
  return {
    branch,
    baseBranch,
    worktreePath,
    workdir: wd,
    hasError: !!(branch || baseBranch || worktreePath || wd),
  };
}

/**
 * 组装 `create_node` 的 `node_spec.git_worktree` 字段。
 * 未开启时返回 `{}`（绝不带 `git_worktree` 键，100% 向后兼容老 Hub / 老 Daemon）。
 */
export function gitWorktreeForRequest(
  form: GitWorktreeFormState,
): { git_worktree?: GitWorktreeSpec } {
  if (!form.enabled) return {};
  const branch = form.branch.trim();
  const baseBranch = form.baseBranch.trim();
  const worktreePath = form.worktreePath.trim();
  return {
    git_worktree: {
      enabled: true,
      ...(branch ? { branch } : {}),
      ...(baseBranch ? { base_branch: baseBranch } : {}),
      ...(worktreePath ? { worktree_path: worktreePath } : {}),
    },
  };
}

/** 从 Hub / Daemon 返回的错误串或错误码中提取闭集 `git_worktree_*` 错误码。 */
export function extractGitWorktreeErrorCode(raw?: string | null): GitWorktreeErrorCode | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (ERROR_CODE_SET.has(trimmed)) return trimmed as GitWorktreeErrorCode;
  const match = ERROR_CODE_EXTRACT_RE.exec(trimmed);
  if (match && ERROR_CODE_SET.has(match[1])) {
    return match[1] as GitWorktreeErrorCode;
  }
  return null;
}

export function gitWorktreeErrorI18nKey(code: GitWorktreeErrorCode): string {
  return `gitWorktree.error.${code}`;
}

/** 将 `git_worktree_*` 错误码翻译为当前语言（中/英）人话；非 worktree 错误返回 null。 */
export function describeGitWorktreeError(raw?: string | null): string | null {
  const code = extractGitWorktreeErrorCode(raw);
  if (!code) return null;
  return t(gitWorktreeErrorI18nKey(code));
}

function sanitizeProjectedBranch(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (validateWorktreeBranchInput(raw) !== null) return null;
  const v = raw.trim();
  return v || null;
}

function sanitizeProjectedBase(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (validateWorktreeBaseBranchInput(raw) !== null) return null;
  const v = raw.trim();
  return v || null;
}

function sanitizeProjectedSourceRepo(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (validateWorktreePathInput(raw, { allowTilde: false }) !== null) return null;
  const v = raw.trim();
  return v || null;
}

/**
 * 合并 `configRead` / `node` / `session` / `node.config_snapshot` 的只读 worktree 元数据。
 * 普通节点或老 Hub 无字段时返回 `null`（UI 完全不占位）。
 */
export function extractWorktreeMetadata(
  node?: Pick<HubNode, 'worktree_branch' | 'worktree_base_branch' | 'worktree_source_repo' | 'config_snapshot'> | null,
  session?: Pick<Session, 'worktree_branch' | 'worktree_base_branch' | 'worktree_source_repo'> | null,
  configRead?: Pick<NodeConfigRead, 'worktree_branch' | 'worktree_base_branch' | 'worktree_source_repo'> | null,
): WorktreeMetadata | null {
  const snap = node?.config_snapshot;
  const branch = sanitizeProjectedBranch(
    configRead?.worktree_branch
      ?? node?.worktree_branch
      ?? session?.worktree_branch
      ?? snap?.worktree_branch,
  );
  const baseBranch = sanitizeProjectedBase(
    configRead?.worktree_base_branch
      ?? node?.worktree_base_branch
      ?? session?.worktree_base_branch
      ?? snap?.worktree_base_branch,
  );
  const sourceRepo = sanitizeProjectedSourceRepo(
    configRead?.worktree_source_repo
      ?? node?.worktree_source_repo
      ?? session?.worktree_source_repo
      ?? snap?.worktree_source_repo,
  );
  if (!branch && !baseBranch && !sourceRepo) return null;
  return { branch, baseBranch, sourceRepo };
}
