// @ts-nocheck -- repository test scripts run directly under Bun.
// #6141 (父卡 #6136 PR 3) — 新建节点 Git Worktree 表单序列化/前置校验、15 种错误码中英翻译、
// 节点详情只读投影、delete_node 安全复选框（默认不传/显式 true/git_worktree_dirty 提示）完整单测
// run: bun src/git-worktree.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  describeGitWorktreeError,
  EMPTY_GIT_WORKTREE_FORM,
  extractGitWorktreeErrorCode,
  extractWorktreeMetadata,
  GIT_WORKTREE_ERROR_CODES,
  gitWorktreeErrorI18nKey,
  gitWorktreeForRequest,
  validateWorktreeBaseBranchInput,
  validateWorktreeBranchInput,
  validateWorktreeForm,
  validateWorktreePathInput,
} from './git-worktree';
import { buildCreateNodeSpec } from './create-node-request';
import { createRequestVerdict } from './create-request-status';
import { actionMessageTone } from './node-danger-actions';
import { fetchNodeLifecycleRequest, runNodeLifecycleAction, type HubConfig } from './api';
import { setLanguagePreference, t } from './i18n';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

const baseSpecInput = {
  name: 'wt-worker',
  runtimeId: 'claude-agent-sdk',
  model: 'claude-sonnet-4',
  runtimeModels: ['claude-sonnet-4'],
  permissionMode: 'default',
  maxTurns: '',
  budget: '',
  workdirField: { workdir: '/home/alice/repo' },
};

// 1. Serialization: default OFF omits git_worktree completely; ON serializes non-empty fields cleanly
{
  const offField = gitWorktreeForRequest(EMPTY_GIT_WORKTREE_FORM);
  const offSpec = buildCreateNodeSpec({ ...baseSpecInput, gitWorktreeField: offField });
  ck('默认关闭时 gitWorktreeForRequest 返回空对象且 buildCreateNodeSpec 绝不带 git_worktree 键',
    Object.keys(offField).length === 0 && !('git_worktree' in offSpec));

  const onMinimal = gitWorktreeForRequest({ enabled: true, branch: '  ', baseBranch: '', worktreePath: '' });
  const onMinimalSpec = buildCreateNodeSpec({ ...baseSpecInput, gitWorktreeField: onMinimal });
  ck('开启且可选字段全留空时仅传 { enabled: true }',
    JSON.stringify(onMinimalSpec.git_worktree) === JSON.stringify({ enabled: true }));

  const onFull = gitWorktreeForRequest({
    enabled: true,
    branch: ' feat/wt-1 ',
    baseBranch: ' main ',
    worktreePath: ' ~/worktrees/wt-1 ',
  });
  const onFullSpec = buildCreateNodeSpec({ ...baseSpecInput, gitWorktreeField: onFull });
  ck('开启并填写 branch / base_branch / worktree_path 时按 Hub #4181 精确字段名序列化',
    JSON.stringify(onFullSpec.git_worktree) === JSON.stringify({
      enabled: true,
      branch: 'feat/wt-1',
      base_branch: 'main',
      worktree_path: '~/worktrees/wt-1',
    }));
}

// 2. Client-side lightweight validation (exact mirror of Hub git-worktree-validate.ts)
{
  ck('合法分支名、留空与多级斜杠分支通过校验',
    validateWorktreeBranchInput('') === null
    && validateWorktreeBranchInput('agent/worker-1') === null
    && validateWorktreeBranchInput('feat/2026_wt.v1') === null);

  ck('拦截 - 开头分支、控制字符、空字节、空格、..、@{、.lock、保留名 HEAD/@ 与超长分支',
    validateWorktreeBranchInput('--upload-pack=pwn') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('feat\u0000x') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('feat\nbar') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('feat bad') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('feat;rm -rf /') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('a..b') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('feat@{0}') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('feat.lock') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('HEAD') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('@') === 'git_worktree_invalid_branch'
    && validateWorktreeBranchInput('b'.repeat(201)) === 'git_worktree_invalid_branch');

  ck('基准分支校验放行 main/origin/main/v1.0.0，拦截 - 开头、..、@{ 与控制符',
    validateWorktreeBaseBranchInput('') === null
    && validateWorktreeBaseBranchInput('main') === null
    && validateWorktreeBaseBranchInput('origin/main') === null
    && validateWorktreeBaseBranchInput('-v') === 'git_worktree_invalid_base'
    && validateWorktreeBaseBranchInput('main..dev') === 'git_worktree_invalid_base'
    && validateWorktreeBaseBranchInput('main@{1}') === 'git_worktree_invalid_base'
    && validateWorktreeBaseBranchInput('main\u0000') === 'git_worktree_invalid_base');

  ck('worktree_path 校验放行绝对路径(/…、~/…、C:\\…)，拦截相对路径、.. 穿越、元字符与控制符',
    validateWorktreePathInput('') === null
    && validateWorktreePathInput('/home/alice/wt-1') === null
    && validateWorktreePathInput('~/wt-1') === null
    && validateWorktreePathInput('C:\\Users\\alice\\wt-1') === null
    && validateWorktreePathInput('rel/wt-1') === 'git_worktree_invalid_path'
    && validateWorktreePathInput('/home/alice/../etc/shadow') === 'git_worktree_invalid_path'
    && validateWorktreePathInput('/home/alice/wt$(id)') === 'git_worktree_invalid_path'
    && validateWorktreePathInput('/home/alice/wt\u0000') === 'git_worktree_invalid_path'
    && validateWorktreePathInput('/' + 'a'.repeat(1025)) === 'git_worktree_invalid_path');

  const offVal = validateWorktreeForm({ enabled: false, branch: '-bad', baseBranch: '-bad', worktreePath: '../bad' }, '/home/../bad');
  const onWdBad = validateWorktreeForm({ enabled: true, branch: '', baseBranch: '', worktreePath: '' }, '/home/alice/../escape');
  ck('关闭开关时不阻断提交；开启开关时拦截带 .. 穿越的 workdir',
    !offVal.hasError && onWdBad.hasError && onWdBad.workdir === 'git_worktree_invalid_path');
}

// 3. All 15 git_worktree_* error codes: extraction + bilingual zh/en translations + createRequestVerdict
{
  let allBilingualOk = true;
  for (const code of GIT_WORKTREE_ERROR_CODES) {
    const key = gitWorktreeErrorI18nKey(code);
    setLanguagePreference('zh');
    const zh = t(key);
    setLanguagePreference('en');
    const en = t(key);
    if (!zh || zh === key || !en || en === key || zh === en) {
      allBilingualOk = false;
      console.error('Missing or identical zh/en copy for', code, { zh, en });
    }
  }
  setLanguagePreference('zh');
  ck(`全部 ${GIT_WORKTREE_ERROR_CODES.length} 种 git_worktree_* 错误码均有独立中英双语翻译`, allBilingualOk);

  ck('extractGitWorktreeErrorCode 支持纯码、daemon 冒号详情与嵌入文本',
    extractGitWorktreeErrorCode('git_worktree_dirty') === 'git_worktree_dirty'
    && extractGitWorktreeErrorCode('git_worktree_dirty: uncommitted changes') === 'git_worktree_dirty'
    && extractGitWorktreeErrorCode('validate: git_worktree_branch_exists (branch exists)') === 'git_worktree_branch_exists'
    && extractGitWorktreeErrorCode('unrelated_error') === null);

  const dirtyZh = describeGitWorktreeError('git_worktree_dirty');
  setLanguagePreference('en');
  const dirtyEn = describeGitWorktreeError('git_worktree_dirty');
  setLanguagePreference('zh');
  ck('git_worktree_dirty 中英提示均明确告知已安全保留代码目录，且 actionMessageTone 判为 warn',
    !!dirtyZh && dirtyZh.includes('未提交改动') && dirtyZh.includes('已安全保留代码目录')
    && !!dirtyEn && dirtyEn.toLowerCase().includes('safely preserved')
    && actionMessageTone(dirtyZh) === 'warn'
    && actionMessageTone(dirtyEn) === 'warn');

  const verdict = createRequestVerdict({
    request_id: 'cr_1',
    status: 'failed',
    error: 'git_worktree_not_a_repo: not a git repo',
    runtime: 'claude-agent-sdk',
  });
  ck('createRequestVerdict 将 daemon 返回的 git_worktree_not_a_repo 翻译为人话',
    verdict.kind === 'failed' && verdict.text.includes('Git 仓库') && verdict.text.includes('git_worktree_not_a_repo'));
}

// 4. Read-only worktree metadata projection
{
  ck('非 worktree / 老节点返回 null（零占位）',
    extractWorktreeMetadata({ runtime: 'codex' }, { runtime: 'codex' }, null) === null);

  const meta = extractWorktreeMetadata(
    { worktree_branch: 'agent/w1', worktree_base_branch: 'main', worktree_source_repo: '/home/alice/repo' },
    { worktree_branch: 'agent/old' },
    null,
  );
  ck('node 投影优先于 session 并完整提取 branch / baseBranch / sourceRepo',
    meta?.branch === 'agent/w1' && meta?.baseBranch === 'main' && meta?.sourceRepo === '/home/alice/repo');

  const metaFromConfig = extractWorktreeMetadata(
    { worktree_branch: 'agent/old', config_snapshot: { worktree_source_repo: '/home/alice/snap' } },
    null,
    { worktree_branch: 'agent/fresh', worktree_base_branch: 'release/1', worktree_source_repo: '/home/alice/fresh' },
  );
  ck('configRead 投影优先于 node / snapshot',
    metaFromConfig?.branch === 'agent/fresh'
    && metaFromConfig?.baseBranch === 'release/1'
    && metaFromConfig?.sourceRepo === '/home/alice/fresh');

  const metaUnsafe = extractWorktreeMetadata(
    { worktree_branch: '-bad', worktree_base_branch: 'main..dev', worktree_source_repo: '/home/../etc' },
    null,
    null,
  );
  ck('畸形/不安全投影值被过滤返回 null', metaUnsafe === null);
}

// 5. delete_node remove_worktree default omitted / explicit false omitted / explicit true forwarded + lifecycle receipt
{
  const cfg: HubConfig = { serverUrl: 'http://hub-wt.invalid', token: 'tok_u', networkId: 'net_1' };
  const origFetch = globalThis.fetch;
  const sentArgs: Array<{ name: string; args: Record<string, unknown> }> = [];
  let lifecycleQuery = '';

  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/node-lifecycle-requests')) {
      lifecycleQuery = url;
      return new Response(JSON.stringify({
        ok: true,
        request: {
          kind: 'delete',
          request_id: 'sr_wt_1',
          node_id: 'n_wt',
          status: 'stop_failed',
          error: 'git_worktree_dirty',
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const env = JSON.parse(String(init?.body ?? '{}'));
    sentArgs.push({ name: env.params.name, args: env.params.arguments });
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: { content: [{ text: JSON.stringify({ ok: true, request_id: 'sr_wt_1' }) }] },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    await runNodeLifecycleAction(cfg, 'delete_node', { node_id: 'n_wt', alias: 'wt-worker' });
    await runNodeLifecycleAction(cfg, 'delete_node', { node_id: 'n_wt', alias: 'wt-worker' }, { removeWorktree: false });
    await runNodeLifecycleAction(cfg, 'delete_node', { node_id: 'n_wt', alias: 'wt-worker' }, { removeWorktree: true });
    await runNodeLifecycleAction(cfg, 'stop_node', { node_id: 'n_wt', alias: 'wt-worker' }, { removeWorktree: true });

    ck('delete_node 默认不传 remove_worktree；显式 false 不传；显式 true 透传 remove_worktree: true；stop_node 永不带该字段',
      sentArgs.length === 4
      && !('remove_worktree' in sentArgs[0].args)
      && !('remove_worktree' in sentArgs[1].args)
      && sentArgs[2].args.remove_worktree === true
      && !('remove_worktree' in sentArgs[3].args));

    const receipt = await fetchNodeLifecycleRequest(cfg, 'delete', 'sr_wt_1');
    ck('fetchNodeLifecycleRequest 支持 kind=delete 并读回 stop_failed + git_worktree_dirty',
      lifecycleQuery.includes('kind=delete')
      && receipt?.status === 'stop_failed'
      && receipt?.error === 'git_worktree_dirty');
  } finally {
    globalThis.fetch = origFetch;
  }
}

// 6. Source-level UI wiring guards
{
  const wizSrc = readFileSync(join(import.meta.dir, 'CreateNodeWizardScreen.tsx'), 'utf8');
  const wizSectionSrc = readFileSync(join(import.meta.dir, 'GitWorktreeWizardSection.tsx'), 'utf8');
  const detailSrc = readFileSync(join(import.meta.dir, 'NodeDetailScreen.tsx'), 'utf8');
  const cardSrc = readFileSync(join(import.meta.dir, 'NodeWorktreeCard.tsx'), 'utf8');

  ck('CreateNodeWizardScreen 接入 GitWorktreeWizardSection、默认 EMPTY_GIT_WORKTREE_FORM、前置校验与错误翻译',
    wizSrc.includes('EMPTY_GIT_WORKTREE_FORM')
    && wizSrc.includes('validateWorktreeForm(')
    && wizSrc.includes('gitWorktreeField: gitWorktreeForRequest(worktreeForm)')
    && wizSrc.includes('describeGitWorktreeError(res.error)')
    && wizSrc.includes('<GitWorktreeWizardSection'));

  ck('GitWorktreeWizardSection 提供默认关闭开关、可选 branch/base_branch 与可折叠高级 worktree_path',
    wizSectionSrc.includes('create-git-worktree-toggle')
    && wizSectionSrc.includes('create-git-worktree-branch-input')
    && wizSectionSrc.includes('create-git-worktree-base-input')
    && wizSectionSrc.includes('create-git-worktree-advanced-toggle')
    && wizSectionSrc.includes('create-git-worktree-path-input'));

  ck('NodeDetailScreen 展示 NodeWorktreeCard，仅对含 worktree 元数据的节点在删除弹窗显示默认未勾选复选框并处理 git_worktree_dirty',
    detailSrc.includes('const worktreeMeta = extractWorktreeMetadata(node, s);')
    && detailSrc.includes('<NodeWorktreeCard metadata={worktreeMeta} testID="node-overview-worktree" />')
    && detailSrc.includes('const [removeWorktree, setRemoveWorktree] = useState(false);')
    && detailSrc.includes("pendingAction === 'delete_node' && worktreeMeta ?")
    && detailSrc.includes('<DeleteNodeWorktreeCheckbox')
    && detailSrc.includes("fetchNodeLifecycleRequest(effectiveCfg, 'delete', deleteWatch.requestId)")
    && detailSrc.includes('describeGitWorktreeError('));

  ck('NodeWorktreeCard 无数据时 return null，且使用 radius.* token 无裸 Modal',
    cardSrc.includes('if (!metadata) return null;')
    && cardSrc.includes('delete-node-remove-worktree')
    && !/<Modal[\s>]/.test(cardSrc));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
