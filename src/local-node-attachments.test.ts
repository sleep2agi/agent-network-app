// #6012（父卡 #5985）Local 体验 ⑪：桌面端本机节点文件双向直传与本机直开单测
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  activateLocalIpcReplyAttachmentsScope,
  buildLocalCompatRetryPayload,
  buildSyntheticLocalFileId,
  buildTaskAttachment,
  canUseLocalAttachmentForNode,
  extractLocalIpcTaskCompletedAttachments,
  getLocalIpcReplyAttachments,
  isLocalAttachmentCompatError,
  isLocalAttachmentsCapableVersion,
  isLocalOpenBlockedByName,
  isSyntheticLocalFileId,
  LOCAL_BINARY_COMMAND,
  LOCAL_OPEN_BLOCKED_MESSAGE,
  LOCAL_OPEN_COMMAND,
  LOCAL_REPLY_INDEX_COMMAND,
  LOCAL_REVEAL_COMMAND,
  LOCAL_STAGE_CHUNK_BYTES,
  LOCAL_STAGE_COMMAND,
  localAttachmentTextHint,
  MAX_LOCAL_STAGE_BYTES,
  nodeSupportsLocalAttachments,
  normalizeLocalRelPath,
  openLocalNodeFile,
  planLocalAttachmentSend,
  readLocalNodeBinary,
  readLocalNodeReplyAttachments,
  recordLocalIpcReplyAttachments,
  resolveLocalOnlyImageOpenAction,
  revealLocalNodeFile,
  setLocalAttachmentInvokerForTest,
  stageLocalNodeAttachment,
  supportsLocalAttachments,
} from './local-node-attachments';
import {
  cleanAttachmentDebugText,
  parseMetaAttachmentRefs,
  parseMetaReplyAttachmentRefs,
} from './attachment-display';
import { normalizeMetaLocalAttachments, SendTaskError } from './api';
import { MAX_UPLOAD_BYTES, oversizeMessage, sendBlocker } from './image-draft';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    console.error(`  ✗ ${name}`, detail ?? '');
  }
};

console.log('local-node-attachments (#6012 本机节点文件双向直传与本机直开)');

const CFG = {
  serverUrl: 'https://hub.example.com',
  token: 'utok_test_6012',
  networkId: 'net_6012',
};

// 1. 发送路由规划：远程/移动端不变；本机新版节点零阻塞秒发；本机老 .238 节点保底兼容且突破 12MB
{
  const remotePlan = planLocalAttachmentSend({
    isTauriDesktop: true,
    isLocalNode: false,
    localNodeId: 'n_remote',
    nodeCapable: true,
    fileSize: 2 * 1024 * 1024,
  });
  ck('远程节点恒走 hub_only（12MB 上限不变）',
    remotePlan.mode === 'hub_only' && remotePlan.maxBytes === MAX_UPLOAD_BYTES);

  const webPlan = planLocalAttachmentSend({
    isTauriDesktop: false,
    isLocalNode: true,
    localNodeId: 'n_local',
    nodeCapable: true,
    fileSize: 2 * 1024 * 1024,
  });
  ck('非 Tauri（Web/移动端）恒走 hub_only',
    webPlan.mode === 'hub_only' && webPlan.maxBytes === MAX_UPLOAD_BYTES);

  const capableSmall = planLocalAttachmentSend({
    isTauriDesktop: true,
    isLocalNode: true,
    localNodeId: 'n_local',
    nodeCapable: supportsLocalAttachments({ local_attachments_capable: undefined }, { localAttachments: true }),
    fileSize: 3 * 1024 * 1024,
  });
  const capableBig = planLocalAttachmentSend({
    isTauriDesktop: true,
    isLocalNode: true,
    localNodeId: 'n_local',
    nodeCapable: supportsLocalAttachments({ local_attachments_capable: true }, { localAttachments: false }),
    fileSize: 40 * 1024 * 1024,
  });
  ck('IPC hello.capabilities.localAttachments=true（无需 Hub DB 字段）即激活 local_first 且突破 12MB 至 200MB',
    capableSmall.mode === 'local_first'
    && capableSmall.maxBytes === MAX_LOCAL_STAGE_BYTES
    && capableBig.mode === 'local_first'
    && supportsLocalAttachments(null, { localAttachments: true }) === true
    && supportsLocalAttachments({ local_attachments_capable: false }, { localAttachments: false }) === false);

  // P0 #2：Windows 无本机 IPC 时按节点 semver 版本激活 local_first
  const win247 = planLocalAttachmentSend({
    isTauriDesktop: true,
    isLocalNode: true,
    localNodeId: 'n_win_247',
    nodeCapable: supportsLocalAttachments({ version: '2.5.0-preview.247' }, { localAttachments: false }),
    fileSize: 3 * 1024 * 1024,
  });
  ck('P0 #2：isLocalAttachmentsCapableVersion 精确判定 semver 阈值（Windows 无需 IPC 激活 local_first）',
    isLocalAttachmentsCapableVersion(undefined) === false
    && isLocalAttachmentsCapableVersion('2.3.15') === false
    && isLocalAttachmentsCapableVersion('2.5.0-preview.238') === false
    && isLocalAttachmentsCapableVersion('2.5.0-preview.246') === false
    && isLocalAttachmentsCapableVersion('2.5.0-preview.247') === true
    && isLocalAttachmentsCapableVersion('v2.5.0-preview.248') === true
    && isLocalAttachmentsCapableVersion('2.5.0') === true
    && isLocalAttachmentsCapableVersion('2.5.1') === true
    && isLocalAttachmentsCapableVersion('2.6.0-preview.1') === true
    && win247.mode === 'local_first'
    && supportsLocalAttachments({ version: '2.5.0-preview.238' }, { localAttachments: true }) === true
    && supportsLocalAttachments({ version: '2.5.0-preview.246' }, { localAttachments: false }) === false);

  const oldNodeSmall = planLocalAttachmentSend({
    isTauriDesktop: true,
    isLocalNode: true,
    localNodeId: 'n_old238',
    nodeCapable: nodeSupportsLocalAttachments({ local_attachments_capable: undefined }, { localAttachments: false }),
    fileSize: 2 * 1024 * 1024,
  });
  const oldNodeLarge = planLocalAttachmentSend({
    isTauriDesktop: true,
    isLocalNode: true,
    localNodeId: 'n_old238',
    nodeCapable: false,
    fileSize: 30 * 1024 * 1024,
  });
  ck('本机老 .238 节点：≤12MB 走 local_stage_with_hub_compat 保底不打挂，>12MB 走 local_only_large 突破 12MB',
    oldNodeSmall.mode === 'local_stage_with_hub_compat'
    && oldNodeLarge.mode === 'local_only_large'
    && oldNodeLarge.maxBytes === MAX_LOCAL_STAGE_BYTES);
}

// 2. 草稿体积守卫：默认仍拦截 >12MB，本机直传放宽至 200MB
{
  const f30m = { uri: 'blob:1', fileName: 'dataset.zip', mimeType: 'application/zip', fileSize: 30 * 1024 * 1024 };
  const f250m = { uri: 'blob:2', fileName: 'huge.bin', mimeType: 'application/octet-stream', fileSize: 250 * 1024 * 1024 };
  ck('oversizeMessage / sendBlocker 默认拦截 30MB，本机 200MB 放行 30MB 且拦截 250MB',
    oversizeMessage(f30m) !== null
    && oversizeMessage(f30m, MAX_LOCAL_STAGE_BYTES) === null
    && sendBlocker([f30m], () => false, MAX_LOCAL_STAGE_BYTES) === null
    && sendBlocker([f250m], () => false, MAX_LOCAL_STAGE_BYTES) !== null);
}

// 3. 路径校验、跨节点隔离与合成 file_id
{
  ck('normalizeLocalRelPath 拒绝绝对路径、Windows 盘符、反斜杠、控制字符与 .. 逃逸',
    normalizeLocalRelPath('.anet/local-attachments/20261208/a_README.md') === '.anet/local-attachments/20261208/a_README.md'
    && normalizeLocalRelPath('../secret.txt') === null
    && normalizeLocalRelPath('F:\\anet_tmwork\\README.md') === null
    && normalizeLocalRelPath('/Users/alice/a.png') === null
    && normalizeLocalRelPath('//server/share/a.png') === null
    && normalizeLocalRelPath('docs/a\nb.txt') === null
    && normalizeLocalRelPath('docs/a\tb.txt') === null
    && normalizeLocalRelPath('docs/a\x7fb.txt') === null
    && normalizeLocalRelPath('') === null);

  const synId = buildSyntheticLocalFileId('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2');
  ck('合成 local_ file_id 合法且可与真实 Hub file_id 明确区分',
    isSyntheticLocalFileId(synId)
    && !isSyntheticLocalFileId('f1e2d3c4b5a69788'));

  ck('canUseLocalAttachmentForNode 严格校验非空 local_node_id 等于当前节点（严禁 fail-open）',
    canUseLocalAttachmentForNode({ localRelPath: 'README.md', localNodeId: 'n_a' }, 'n_a', true) === true
    && canUseLocalAttachmentForNode({ localRelPath: 'README.md', localNodeId: 'n_b' }, 'n_a', true) === false
    && canUseLocalAttachmentForNode({ localRelPath: 'README.md', localNodeId: undefined }, 'n_a', true) === false
    && canUseLocalAttachmentForNode({ localRelPath: 'README.md', localNodeId: '   ' }, 'n_a', true) === false
    && canUseLocalAttachmentForNode({ localRelPath: 'README.md', localNodeId: 'n_a' }, 'n_a', false) === false
    && canUseLocalAttachmentForNode({ localRelPath: '../escape.md', localNodeId: 'n_a' }, 'n_a', true) === false);

  // Blocker #1 & #3：local_only 绝不填合成 file_id + meta.local_attachments 规范化 + 400 bad_attachments compat retry
  const localOnlyAtt = buildTaskAttachment(
    { fileName: 'dataset_30m.zip' },
    {
      size: 30 * 1024 * 1024,
      mime: 'application/zip',
      local_rel_path: '.anet/local-attachments/20261208/aaaa_dataset_30m.zip',
      local_only: true,
      local_node_id: 'n_local_1',
    },
  );
  const uploadedAtt = buildTaskAttachment(
    { fileName: 'note.pdf' },
    {
      file_id: 'f_hub_real_1234',
      size: 1024,
      mime: 'application/pdf',
      local_rel_path: '.anet/local-attachments/20261208/bbbb_note.pdf',
      local_node_id: 'n_local_1',
    },
  );
  const badAttErr = new SendTaskError('HTTP 400 on /api/task (bad_attachments)', 400, 'bad_attachments', 'net_1');
  const retryPlan = buildLocalCompatRetryPayload([localOnlyAtt, uploadedAtt]);
  const metaLocal = normalizeMetaLocalAttachments(retryPlan.metaLocalAttachments);
  const metaRemoteOnly = normalizeMetaLocalAttachments([
    { type: 'file', file_id: 'f_remote_only_1234', name: 'remote.png', mime: 'image/png', size: 100 },
  ]);
  ck('Blocker #1/#3 + P0 #1：local_only 无合成 file_id，已上传项在 meta.local_attachments 保留真实 file_id 供节点去重，纯远程不写 meta.local_attachments',
    localOnlyAtt.file_id === undefined
    && !('file_id' in localOnlyAtt)
    && uploadedAtt.file_id === 'f_hub_real_1234'
    && isLocalAttachmentCompatError(badAttErr) === true
    && isLocalAttachmentCompatError(new SendTaskError('HTTP 500 on /api/task', 500, 'internal')) === false
    && retryPlan.shouldRetry === true
    && retryPlan.compatAttachments?.length === 1
    && retryPlan.compatAttachments[0]!.file_id === 'f_hub_real_1234'
    && metaLocal.length === 2
    && metaLocal[0]!.file_id === undefined
    && metaLocal[0]!.local_rel_path === '.anet/local-attachments/20261208/aaaa_dataset_30m.zip'
    && metaLocal[0]!.local_node_id === 'n_local_1'
    && metaLocal[0]!.local_only === true
    && metaLocal[1]!.file_id === 'f_hub_real_1234'
    && metaLocal[1]!.local_only === false
    && metaRemoteOnly.length === 0);

  // Blocker #4：消费本机 IPC task_completed 事件并强校验 local_node_id
  const ipcExtracted = extractLocalIpcTaskCompletedAttachments(
    {
      seq: 21,
      ts: '2026-12-08T08:00:00Z',
      taskId: 't_reply_99',
      kind: 'task_completed',
      data: {
        reply_attachments: [
          {
            type: 'file',
            name: 'chart.png',
            mime: 'image/png',
            size: 12345,
            local_rel_path: 'outputs/chart.png',
            local_only: true,
            local_node_id: 'n_auth_1',
          },
          {
            type: 'file',
            name: 'spoofed_other_node.png',
            local_rel_path: 'outputs/spoof.png',
            local_only: true,
            local_node_id: 'n_other',
          },
          {
            type: 'file',
            name: 'missing_node_id.png',
            local_rel_path: 'outputs/no_node.png',
            local_only: true,
          },
          {
            type: 'file',
            name: 'escape.png',
            local_rel_path: '../secret.png',
            local_only: true,
            local_node_id: 'n_auth_1',
          },
        ],
      },
    },
    'n_auth_1',
  );
  ck('Blocker #4/#9：task_completed 仅放行 local_node_id === 认证节点且路径安全的附件',
    ipcExtracted !== null
    && ipcExtracted.taskId === 't_reply_99'
    && ipcExtracted.attachments.length === 1
    && ipcExtracted.attachments[0]!.localRelPath === 'outputs/chart.png'
    && ipcExtracted.attachments[0]!.localNodeId === 'n_auth_1'
    && ipcExtracted.attachments[0]!.localOnly === true);

  // 非阻塞 #6：local_only 图片点击预览绝不弹空白 viewer
  const imgActionBlob = resolveLocalOnlyImageOpenAction({
    key: 'local_abc12345',
    name: 'preview.png',
    mime: 'image/png',
    resolvedUri: 'blob:http://tauri.localhost/123',
    hasLocalFile: true,
  });
  const imgActionFallback = resolveLocalOnlyImageOpenAction({
    key: 'local_abc12345',
    name: 'preview.png',
    hasLocalFile: true,
  });
  ck('local_only 图片点击：有 blob objectUrl 直接进应用内 viewer（非空白），无则回退本机直开',
    imgActionBlob.kind === 'in_app_viewer'
    && imgActionBlob.image.uri === 'blob:http://tauri.localhost/123'
    && imgActionFallback.kind === 'open_local_file');
}

// 4. stageLocalNodeAttachment（仅受控字节与大 Blob 4MB 分片，不接受 source_path）+ 读/开/可执行拦截/定位命令
{
  const calls: Array<{ cmd: string; req: Record<string, unknown> }> = [];
  setLocalAttachmentInvokerForTest(async (cmd, { req }) => {
    calls.push({ cmd, req });
    if (cmd === LOCAL_STAGE_COMMAND) {
      if (req.stage_session_id && req.finish === false) {
        return { matched: true, ok: true, size: 1024 } as any;
      }
      return {
        matched: true,
        ok: true,
        local_rel_path: '.anet/local-attachments/20261208/abcd_sample.bin',
        local_node_id: req.node_id,
        name: req.file_name,
        mime: req.mime ?? 'application/octet-stream',
        size: 12345,
        sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      } as any;
    }
    if (cmd === LOCAL_BINARY_COMMAND) {
      if (req.local_rel_path === 'missing.png') {
        return { matched: true, ok: false, exists: false, error: '文件不存在' } as any;
      }
      return {
        matched: true,
        ok: true,
        exists: true,
        name: 'chart.png',
        mime: 'image/png',
        size: 4,
        bytes_base64: btoa('PNG!'),
      } as any;
    }
    if (cmd === LOCAL_OPEN_COMMAND) {
      if (req.local_rel_path === 'runme_no_ext' || isLocalOpenBlockedByName(String(req.local_rel_path ?? ''))) {
        return {
          matched: true,
          ok: false,
          exists: true,
          blocked_reason: 'executable',
          error: LOCAL_OPEN_BLOCKED_MESSAGE,
        } as any;
      }
      return { matched: true, ok: true, exists: true } as any;
    }
    if (cmd === LOCAL_REVEAL_COMMAND) {
      return { matched: true, ok: true, exists: true } as any;
    }
    if (cmd === LOCAL_REPLY_INDEX_COMMAND) {
      return {
        matched: true,
        ok: true,
        tasks: {
          t_win_1: [
            {
              type: 'file',
              name: 'output_30m.zip',
              mime: 'application/zip',
              size: 31457280,
              local_rel_path: 'outputs/output_30m.zip',
              local_node_id: req.node_id,
              local_only: true,
            },
            {
              type: 'file',
              name: 'spoof.txt',
              local_rel_path: 'outputs/spoof.txt',
              local_node_id: 'n_wrong',
              local_only: true,
            },
          ],
        },
      } as any;
    }
    return { matched: false } as any;
  });

  // 单次字节直落盘（不含 source_path）
  const st1 = await stageLocalNodeAttachment(CFG, 'n_local_1', {
    fileName: 'README.md',
    mime: 'text/markdown',
    bytes: new TextEncoder().encode('# hi'),
  });
  ck('stageLocalNodeAttachment 单次小文件调用受控命令、不传 source_path 并返回 local_rel_path',
    st1.matched && st1.ok && st1.localRelPath.startsWith('.anet/local-attachments/') && calls[0]!.req.source_path === undefined);

  // > 4MB Blob 自动分片流式写入
  calls.length = 0;
  const bigBlob = new Blob([new Uint8Array(LOCAL_STAGE_CHUNK_BYTES * 2 + 128)]);
  const stChunked = await stageLocalNodeAttachment(CFG, 'n_local_1', {
    fileName: 'big.mp4',
    mime: 'video/mp4',
    blob: bigBlob,
  });
  ck('大于 4MB 的 Blob 自动按 4MB 分片流式落盘（3 片，末片 finish=true，绝无 source_path）',
    stChunked.matched && stChunked.ok
    && calls.length === 3
    && calls[0]!.req.finish === false
    && calls[1]!.req.finish === false
    && calls[2]!.req.finish === true
    && calls.every(c => c.req.source_path === undefined)
    && calls[0]!.req.stage_session_id === calls[2]!.req.stage_session_id);

  // 可执行/脚本/应用包拦截守卫（三端扩展名大小写不敏感 + .app 包目录 + Rust 运行期无扩展名 +x 拦截）
  const blockedNames = [
    'run.command', 'INSTALLER.EXE', 'script.bat', 'payload.ps1',
    'shortcut.lnk', 'macro.scpt', 'tool.jar', 'init.sh', 'launcher.desktop',
    'Evil.app', 'Evil.app/Contents/MacOS/bin', 'auto.workflow/Contents/document.wflow',
  ];
  const allowedNames = ['README.md', 'report.pdf', 'chart.png', 'data.csv', 'notes.txt'];
  ck('isLocalOpenBlockedByName 拦截三端可执行/脚本/.app 应用包并放行普通文档',
    blockedNames.every(n => isLocalOpenBlockedByName(n))
    && allowedNames.every(n => !isLocalOpenBlockedByName(n)));

  // readLocalNodeBinary / openLocalNodeFile / revealLocalNodeFile
  const binOk = await readLocalNodeBinary(CFG, 'n_local_1', 'docs/chart.png');
  const binMissing = await readLocalNodeBinary(CFG, 'n_local_1', 'missing.png');
  const binBad = await readLocalNodeBinary(CFG, 'n_local_1', '../etc/passwd');
  const openRes = await openLocalNodeFile(CFG, 'n_local_1', 'README.md');
  const openBlockedExec = await openLocalNodeFile(CFG, 'n_local_1', 'runme_no_ext');
  const openBlockedCmd = await openLocalNodeFile(CFG, 'n_local_1', 'run.command');
  const revRes = await revealLocalNodeFile(CFG, 'n_local_1', 'runme_no_ext');
  calls.length = 0;
  const idxRes = await readLocalNodeReplyAttachments(CFG, 'n_local_1', ['t_win_1']);
  activateLocalIpcReplyAttachmentsScope('scope_reply_idx');
  if (idxRes.matched && idxRes.ok) {
    for (const [tid, refs] of Object.entries(idxRes.tasks)) {
      recordLocalIpcReplyAttachments('scope_reply_idx', tid, refs);
      // 重复写入应去重
      recordLocalIpcReplyAttachments('scope_reply_idx', tid, refs);
    }
  }
  const mergedReply = getLocalIpcReplyAttachments('t_win_1');
  activateLocalIpcReplyAttachmentsScope('scope_other_account');
  const clearedReply = getLocalIpcReplyAttachments('t_win_1');
  ck('P0 #3：readLocalNodeReplyAttachments 零路径直读 reply-index.json，按 node_id 过滤、去重合并且切账号即清空',
    idxRes.matched && idxRes.ok
    && calls.length === 1
    && calls[0]!.cmd === LOCAL_REPLY_INDEX_COMMAND
    && calls[0]!.req.path === undefined
    && idxRes.tasks.t_win_1?.length === 1
    && idxRes.tasks.t_win_1[0]!.localRelPath === 'outputs/output_30m.zip'
    && mergedReply.length === 1
    && clearedReply.length === 0);

  ck('readLocalNodeBinary / open / reveal 正常执行，且 open 拦截可执行与无扩展名 +x（仅保留 reveal）',
    binOk.matched && binOk.ok && new TextDecoder().decode(binOk.bytes) === 'PNG!'
    && binMissing.matched && !binMissing.ok && binMissing.exists === false
    && binBad.matched && !binBad.ok
    && openRes.matched && openRes.ok
    && openBlockedExec.matched && !openBlockedExec.ok && openBlockedExec.blockedReason === 'executable' && openBlockedExec.message === LOCAL_OPEN_BLOCKED_MESSAGE
    && openBlockedCmd.matched && !openBlockedCmd.ok && openBlockedCmd.blockedReason === 'executable'
    && revRes.matched && revRes.ok);

  setLocalAttachmentInvokerForTest(null);
}

// 5. 协议解析与向后兼容（meta.attachments / reply_attachments + 文本本机相对路径提示 + 气泡清洗）
{
  const metaJson = JSON.stringify({
    attachments: [
      {
        type: 'file',
        file_id: 'f1e2d3c4b5a69788',
        name: 'README.md',
        mime: 'text/markdown',
        size: 4096,
        local_rel_path: '.anet/local-attachments/20261208/1234_README.md',
        local_node_id: 'n_shen',
      },
      {
        type: 'file',
        name: 'big_model.gguf',
        mime: 'application/octet-stream',
        size: 50_000_000,
        local_rel_path: '.anet/local-attachments/20261208/5678_big_model.gguf',
        local_only: true,
        local_node_id: 'n_shen',
      },
      {
        type: 'file',
        name: 'evil.txt',
        local_rel_path: '../../etc/passwd',
        local_only: true,
      },
    ],
    reply_attachments: [
      {
        type: 'file',
        file_id: 'aabbccddeeff1122',
        name: 'output.png',
        mime: 'image/png',
        size: 8192,
        local_rel_path: 'outputs/output.png',
        local_node_id: 'n_shen',
      },
    ],
  });
  const sentRefs = parseMetaAttachmentRefs(metaJson);
  const replyRefs = parseMetaReplyAttachmentRefs(metaJson);
  ck('parseMetaAttachmentRefs / parseMetaReplyAttachmentRefs 完整解析 local_rel_path/local_only/local_node_id 并拒绝 .. 逃逸',
    sentRefs.length === 2
    && sentRefs[0]!.localRelPath === '.anet/local-attachments/20261208/1234_README.md'
    && sentRefs[1]!.localOnly === true
    && isSyntheticLocalFileId(sentRefs[1]!.fileId)
    && replyRefs.length === 1
    && replyRefs[0]!.localRelPath === 'outputs/output.png'
    && replyRefs[0]!.localNodeId === 'n_shen');

  const oldHubMetaJson = JSON.stringify({
    attachments: [
      {
        type: 'file',
        file_id: 'f1e2d3c4b5a69788',
        name: 'README.md',
        mime: 'text/markdown',
        size: 4096,
      },
    ],
    local_attachments: [
      {
        name: 'README.md',
        mime: 'text/markdown',
        size: 4096,
        local_rel_path: '.anet/local-attachments/20261208/1234_README.md',
        local_node_id: 'n_shen',
        local_only: false,
      },
      {
        name: 'big_model.gguf',
        mime: 'application/octet-stream',
        size: 50_000_000,
        local_rel_path: '.anet/local-attachments/20261208/5678_big_model.gguf',
        local_node_id: 'n_shen',
        local_only: true,
      },
      {
        name: 'no_node.txt',
        mime: 'text/plain',
        size: 12,
        local_rel_path: 'outputs/no_node.txt',
        local_only: true,
      },
    ],
  });
  const oldHubSent = parseMetaAttachmentRefs(oldHubMetaJson);
  const hint = `请看附件${localAttachmentTextHint('report.pdf', 'application/pdf', '.anet/local-attachments/20261208/abc_report.pdf', 18 * 1024 * 1024)}`;
  const cleaned = cleanAttachmentDebugText(hint);
  ck('老 Hub .319 的 meta.local_attachments 完整回填（缺 local_node_id 拒收），且 cleanAttachmentDebugText 清洗调试文本',
    oldHubSent.length === 2
    && oldHubSent[0]!.fileId === 'f1e2d3c4b5a69788'
    && oldHubSent[0]!.localRelPath === '.anet/local-attachments/20261208/1234_README.md'
    && oldHubSent[0]!.localNodeId === 'n_shen'
    && oldHubSent[1]!.localOnly === true
    && oldHubSent[1]!.localNodeId === 'n_shen'
    && !cleaned.includes('本机相对路径'));
}

// 6. 全链路源码接线守卫（Rust 命令注册 + UI 接线）
{
  const root = join(import.meta.dir, '..');
  const libRs = readFileSync(join(root, 'src-tauri/src/lib.rs'), 'utf8');
  const fsRs = readFileSync(join(root, 'src-tauri/src/local_node_fs.rs'), 'utf8');
  const ipcRs = readFileSync(join(root, 'src-tauri/src/local_ipc.rs'), 'utf8');
  const attachTs = readFileSync(join(root, 'src/attach.ts'), 'utf8');
  const displayTs = readFileSync(join(root, 'src/attachment-display.ts'), 'utf8');
  const localAttTs = readFileSync(join(root, 'src/local-node-attachments.ts'), 'utf8');
  const chatTsx = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const fileDeskTsx = readFileSync(join(root, 'src/AttachmentFileDesktop.tsx'), 'utf8');
  const thumbTsx = readFileSync(join(root, 'src/AuthedWebThumb.tsx'), 'utf8');
  const nodeFilesTsx = readFileSync(join(root, 'src/NodeFilesSection.tsx'), 'utf8');

  ck('Tauri lib.rs 注册全部 5 条 #6012 受控本机文件命令，local_node_fs.rs 含 reply-index.json + Windows GetFileInformationByHandle 硬链接与 //server UNC 拦截，local_ipc.rs 放行 task_completed + localAttachments',
    libRs.includes('local_node_fs::stage_local_node_attachment')
    && libRs.includes('local_node_fs::read_local_node_binary')
    && libRs.includes('local_node_fs::open_local_node_file')
    && libRs.includes('local_node_fs::reveal_local_node_file')
    && libRs.includes('local_node_fs::read_local_node_reply_attachments')
    && fsRs.includes('strip_windows_verbatim_prefix')
    && fsRs.includes('is_unc_path')
    && fsRs.includes('GetFileInformationByHandle')
    && fsRs.includes('n_number_of_links')
    && fsRs.includes('check_not_hardlinked')
    && fsRs.includes('read_local_node_reply_attachments_validates_schema_node_id_secrets_and_links')
    && fsRs.includes('unc_paths_and_unix_hardlinks_are_rejected')
    && ipcRs.includes('"task_completed"')
    && ipcRs.includes('localAttachments'));

  ck('安全收口：无 source_path、无纯文本盲解析、无孤儿后台上传，且音频播放分支优先于通用本机文件分支',
    !fsRs.includes('source_path')
    && !fsRs.includes('validate_stage_source_path')
    && !localAttTs.includes('source_path')
    && !localAttTs.includes('sourcePath')
    && !localAttTs.includes('runBackgroundLocalHubSync')
    && !chatTsx.includes('runBackgroundLocalHubSync')
    && !chatTsx.includes('buildSyntheticLocalFileId')
    && !displayTs.includes('parseLocalAttachmentRefsFromText')
    && !chatTsx.includes('parseLocalAttachmentRefsFromText')
    && !attachTs.includes('localSourcePath')
    && fsRs.includes('validate_open_local_file_target')
    && fsRs.includes('has_unix_executable_bit')
    && fsRs.includes('OPEN_BLOCKED_SAFETY_MSG')
    && fsRs.includes('open_local_node_file_blocks_executables_scripts_app_bundles_and_exec_bits')
    && fileDeskTsx.includes('isLocalOpenBlockedByName(')
    && fileDeskTsx.includes("blockedReason === 'executable'")
    && nodeFilesTsx.includes('isLocalOpenBlockedByName(')
    && nodeFilesTsx.includes("blockedReason === 'executable'")
    && chatTsx.indexOf('<AttachmentAudioDesktop') < chatTsx.indexOf('<AttachmentFileDesktop'));

  ck('ChatScreen / AttachmentFileDesktop / AuthedWebThumb / NodeFilesSection 完整接入本机直传、直显、直开、IPC task_completed 与定位',
    chatTsx.includes('stageLocalNodeAttachment(')
    && chatTsx.includes('planLocalAttachmentSend(')
    && chatTsx.includes('extractLocalIpcTaskCompletedAttachments(')
    && chatTsx.includes('readLocalNodeReplyAttachments(')
    && chatTsx.includes('buildLocalCompatRetryPayload(')
    && chatTsx.includes('resolveLocalOnlyImageOpenAction(')
    && fileDeskTsx.includes('openLocalNodeFile(')
    && fileDeskTsx.includes('revealLocalNodeFile(')
    && thumbTsx.includes('readLocalNodeBinary(')
    && nodeFilesTsx.includes('openLocalNodeFile(')
    && nodeFilesTsx.includes('revealLocalNodeFile('));
}

console.log(`${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
