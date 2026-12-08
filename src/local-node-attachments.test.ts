// #6012（父卡 #5985）Local 体验 ⑪：桌面端本机节点文件双向直传与本机直开单测
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildSyntheticLocalFileId,
  canUseLocalAttachmentForNode,
  isLocalOpenBlockedByName,
  isSyntheticLocalFileId,
  LOCAL_BINARY_COMMAND,
  LOCAL_OPEN_BLOCKED_MESSAGE,
  LOCAL_OPEN_COMMAND,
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
  revealLocalNodeFile,
  setLocalAttachmentInvokerForTest,
  stageLocalNodeAttachment,
} from './local-node-attachments';
import {
  cleanAttachmentDebugText,
  parseLocalAttachmentRefsFromText,
  parseMetaAttachmentRefs,
  parseMetaReplyAttachmentRefs,
} from './attachment-display';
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
    nodeCapable: true,
    fileSize: 3 * 1024 * 1024,
    backgroundHubSync: true,
  });
  const capableBig = planLocalAttachmentSend({
    isTauriDesktop: true,
    isLocalNode: true,
    localNodeId: 'n_local',
    nodeCapable: true,
    fileSize: 40 * 1024 * 1024,
    backgroundHubSync: true,
  });
  ck('本机新版节点走 local_first（突破 12MB 至 200MB；≤12MB 可后台补传，>12MB 纯本机）',
    capableSmall.mode === 'local_first'
    && capableSmall.maxBytes === MAX_LOCAL_STAGE_BYTES
    && capableSmall.allowBackgroundHubSync === true
    && capableBig.mode === 'local_first'
    && capableBig.allowBackgroundHubSync === false);

  const oldNodeSmall = planLocalAttachmentSend({
    isTauriDesktop: true,
    isLocalNode: true,
    localNodeId: 'n_old238',
    nodeCapable: nodeSupportsLocalAttachments({ local_attachments_capable: undefined }),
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
  ck('normalizeLocalRelPath 拒绝绝对路径、Windows 盘符、反斜杠与 .. 逃逸',
    normalizeLocalRelPath('.anet/local-attachments/20261208/a_README.md') === '.anet/local-attachments/20261208/a_README.md'
    && normalizeLocalRelPath('../secret.txt') === null
    && normalizeLocalRelPath('F:\\anet_tmwork\\README.md') === null
    && normalizeLocalRelPath('/Users/alice/a.png') === null
    && normalizeLocalRelPath('') === null);

  const synId = buildSyntheticLocalFileId('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2');
  ck('合成 local_ file_id 合法且可与真实 Hub file_id 明确区分',
    isSyntheticLocalFileId(synId)
    && !isSyntheticLocalFileId('f1e2d3c4b5a69788'));

  ck('canUseLocalAttachmentForNode 严格校验同机节点匹配与 local_node_id 防混用',
    canUseLocalAttachmentForNode({ localRelPath: 'README.md', localNodeId: 'n_a' }, 'n_a', true) === true
    && canUseLocalAttachmentForNode({ localRelPath: 'README.md', localNodeId: 'n_b' }, 'n_a', true) === false
    && canUseLocalAttachmentForNode({ localRelPath: 'README.md' }, 'n_a', false) === false
    && canUseLocalAttachmentForNode({ localRelPath: '../escape.md', localNodeId: 'n_a' }, 'n_a', true) === false);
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

  const hint = `请看附件${localAttachmentTextHint('report.pdf', 'application/pdf', '.anet/local-attachments/20261208/abc_report.pdf', 18 * 1024 * 1024)}`;
  const textRefs = parseLocalAttachmentRefsFromText(hint);
  const cleaned = cleanAttachmentDebugText(hint);
  ck('旧 Hub 文本提示可回填 local_rel_path，且 cleanAttachmentDebugText 清洗掉「本机相对路径」不污染气泡',
    textRefs.length === 1
    && textRefs[0]!.localRelPath === '.anet/local-attachments/20261208/abc_report.pdf'
    && textRefs[0]!.localOnly === true
    && !cleaned.includes('本机相对路径'));
}

// 6. 全链路源码接线守卫（Rust 命令注册 + UI 接线）
{
  const root = join(import.meta.dir, '..');
  const libRs = readFileSync(join(root, 'src-tauri/src/lib.rs'), 'utf8');
  const fsRs = readFileSync(join(root, 'src-tauri/src/local_node_fs.rs'), 'utf8');
  const attachTs = readFileSync(join(root, 'src/attach.ts'), 'utf8');
  const localAttTs = readFileSync(join(root, 'src/local-node-attachments.ts'), 'utf8');
  const chatTsx = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const fileDeskTsx = readFileSync(join(root, 'src/AttachmentFileDesktop.tsx'), 'utf8');
  const thumbTsx = readFileSync(join(root, 'src/AuthedWebThumb.tsx'), 'utf8');
  const nodeFilesTsx = readFileSync(join(root, 'src/NodeFilesSection.tsx'), 'utf8');

  ck('Tauri lib.rs 注册全部 4 条 #6012 受控本机文件命令且 local_node_fs.rs 含 Windows \\\\?\\ 前缀清理',
    libRs.includes('local_node_fs::stage_local_node_attachment')
    && libRs.includes('local_node_fs::read_local_node_binary')
    && libRs.includes('local_node_fs::open_local_node_file')
    && libRs.includes('local_node_fs::reveal_local_node_file')
    && fsRs.includes('strip_windows_verbatim_prefix'));

  ck('安全收口：彻底移除网页层 source_path，Rust 与 UI 双层拦截可执行/脚本直接打开',
    !fsRs.includes('source_path')
    && !fsRs.includes('validate_stage_source_path')
    && !localAttTs.includes('source_path')
    && !localAttTs.includes('sourcePath')
    && !attachTs.includes('localSourcePath')
    && fsRs.includes('validate_open_local_file_target')
    && fsRs.includes('has_unix_executable_bit')
    && fsRs.includes('OPEN_BLOCKED_SAFETY_MSG')
    && fsRs.includes('open_local_node_file_blocks_executables_scripts_app_bundles_and_exec_bits')
    && fileDeskTsx.includes('isLocalOpenBlockedByName(')
    && fileDeskTsx.includes("blockedReason === 'executable'")
    && nodeFilesTsx.includes('isLocalOpenBlockedByName(')
    && nodeFilesTsx.includes("blockedReason === 'executable'"));

  ck('ChatScreen / AttachmentFileDesktop / AuthedWebThumb / NodeFilesSection 完整接入本机直传、直显、直开与定位',
    chatTsx.includes('stageLocalNodeAttachment(')
    && chatTsx.includes('planLocalAttachmentSend(')
    && fileDeskTsx.includes('openLocalNodeFile(')
    && fileDeskTsx.includes('revealLocalNodeFile(')
    && thumbTsx.includes('readLocalNodeBinary(')
    && nodeFilesTsx.includes('openLocalNodeFile(')
    && nodeFilesTsx.includes('revealLocalNodeFile('));
}

console.log(`${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
