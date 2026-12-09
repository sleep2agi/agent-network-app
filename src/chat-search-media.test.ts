// #6038 — 聊天「搜索会话内容」多 Tab（消息 / 文件 / 图片视频 / 链接）与文件卡直查纯逻辑单测
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  extractChatSearchIndex,
  extractExternalLinks,
  fileBadgeFor,
  filterChatSearchFiles,
  filterChatSearchLinks,
  filterChatSearchMedia,
  formatSearchItemDate,
  type ChatSearchSourceMessage,
} from './chat-search-media';
import { chatInfoGroups } from './chat-info-model';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';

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

console.log('chat-search-media (#6038 飞书同款多 Tab 聊天搜索与文件卡直查)');

const SERVER = 'https://y.vansin.top';
const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const D1_AGO = '2026-12-08 10:00:00'; // 1 day ago (within 7d)
const D5_AGO = '2026-12-04 09:30:00'; // 5 days ago (within 7d)
const D15_AGO = '2026-11-24 14:20:00'; // 15 days ago (within 30d, outside 7d)
const D45_AGO = '2026-10-25 08:00:00'; // 45 days ago (outside 30d)

// ── 1. File badge icons (Feishu-style colored badges) ──
{
  ck('fileBadgeFor maps PPT/Word/PDF/Excel/MD/TXT/HTML&Code to distinct Feishu-style badges',
    fileBadgeFor('汇报.pptx').glyph === 'P'
    && fileBadgeFor('方案.docx').glyph === 'W'
    && fileBadgeFor('合同.pdf').glyph === 'PDF'
    && fileBadgeFor('预算.xlsx').glyph === 'X'
    && fileBadgeFor('说明.md').glyph === 'MD'
    && fileBadgeFor('日志.txt').glyph === 'T'
    && fileBadgeFor('index.html').glyph === '</>'
    && fileBadgeFor('config.json').glyph === '</>');
}

// ── 2. External link extraction (excludes Hub /api/files/ and deduplicates per message) ──
{
  const text = [
    '参考飞书文档 [产品规划](https://docs.example.com/plan?id=1) 和 https://github.com/sleep2agi/agent-network-app/pull/1904。',
    '重复出现一次 https://docs.example.com/plan?id=1',
    '带括号链接 (https://en.wikipedia.org/wiki/PPT_(disambiguation))',
    '内部附件不进链接 tab：[汇报.pptx](/api/files/abcdef123456) 和 https://y.vansin.top/api/files/fedcba654321',
    '![截图](https://y.vansin.top/api/files/img123456789)',
  ].join('\n');
  const links = extractExternalLinks(text, SERVER);
  ck('extractExternalLinks extracts markdown & bare http(s) URLs, excludes /api/files/, balances parens, deduplicates',
    links.length === 3
    && links[0]!.url === 'https://docs.example.com/plan?id=1'
    && links[0]!.title === '产品规划'
    && links[0]!.domain === 'docs.example.com'
    && links[1]!.url === 'https://github.com/sleep2agi/agent-network-app/pull/1904'
    && links[1]!.domain === 'github.com'
    && links[2]!.url === 'https://en.wikipedia.org/wiki/PPT_(disambiguation)'
    && links.every(l => !l.url.includes('/api/files/')), links);
}

// ── 3. Full extraction across structured meta, reply attachments, markdown refs, local-direct (#6012), images, videos & links ──
const sampleMessages: ChatSearchSourceMessage[] = [
  // Index 0 (newest): pure text talking about "ppt" — MUST NOT appear in files tab!
  {
    key: 'msg_text_only',
    sentText: '帮我找一下上次生成的 ppt 汇报文件，谢谢',
    replyText: '好的，你可以直接切到「文件」Tab 搜索 ppt。',
    sentSenderName: '我',
    sentIsCurrentUser: true,
    replySenderName: 'TM门户鸽',
    createdAt: D1_AGO,
  },
  // Index 1: reply has PPTX (structured + markdown duplicate of same fileId) + PDF + external link
  {
    key: 'msg_ppt_and_pdf',
    sentText: '生成一份 Q4 汇报 PPT 并附带 PDF 版本',
    replyText: '已生成 [Q4季度汇报.pptx](/api/files/file_ppt_0001) 与在线看板 https://board.example.com/q4',
    sentSenderName: '我',
    sentIsCurrentUser: true,
    replySenderName: 'TM门户鸽',
    createdAt: D1_AGO,
    replyAttachments: [
      {
        key: 'file_ppt_0001',
        name: 'Q4季度汇报.pptx',
        isImage: false,
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        size: 587_776,
        uri: `${SERVER}/api/files/file_ppt_0001`,
        needsAuth: true,
      },
      {
        key: 'file_pdf_0002',
        name: 'Q4汇报终版.pdf',
        isImage: false,
        mime: 'application/pdf',
        size: 1_240_000,
        uri: `${SERVER}/api/files/file_pdf_0002`,
        needsAuth: true,
      },
    ],
  },
  // Index 2: user sent DOCX + XLSX + screenshot image + local-only #6012 direct file
  {
    key: 'msg_user_docs_and_img',
    sentText: '这是原始需求文档和表格，以及页面截图',
    sentSenderName: '我',
    sentIsCurrentUser: true,
    replySenderName: 'TM门户鸽',
    createdAt: D5_AGO,
    sentAttachments: [
      {
        key: 'file_doc_0003',
        name: '需求评审说明.docx',
        isImage: false,
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: 84_200,
        uri: `${SERVER}/api/files/file_doc_0003`,
        needsAuth: true,
      },
      {
        key: 'file_xls_0004',
        name: '指标统计.xlsx',
        isImage: false,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: 42_100,
        uri: `${SERVER}/api/files/file_xls_0004`,
        needsAuth: true,
      },
      {
        key: 'img_shot_0005',
        name: 'feishu-ref.png',
        isImage: true,
        mime: 'image/png',
        size: 210_000,
        uri: `${SERVER}/api/files/img_shot_0005`,
        needsAuth: true,
      },
      {
        key: 'local_1234abcd_18',
        name: 'slides-draft.pptx',
        isImage: false,
        mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        size: 320_000,
        localRelPath: '.anet/local-attachments/slides-draft.pptx',
        localOnly: true,
        localNodeId: 'node_local_1',
      },
    ],
  },
  // Index 3 (15d ago): MD + TXT + MP4 video
  {
    key: 'msg_15d_code_video',
    sentText: '发版总结和录屏',
    replyText: '详见 https://release.example.com/v2',
    sentSenderName: '我',
    sentIsCurrentUser: true,
    replySenderName: 'TM门户鸽',
    createdAt: D15_AGO,
    replyAttachments: [
      {
        key: 'file_md_0006',
        name: 'README.md',
        isImage: false,
        mime: 'text/markdown',
        size: 4_096,
        uri: `${SERVER}/api/files/file_md_0006`,
        needsAuth: true,
      },
      {
        key: 'file_txt_0007',
        name: 'deploy.txt',
        isImage: false,
        mime: 'text/plain',
        size: 2_048,
        uri: `${SERVER}/api/files/file_txt_0007`,
        needsAuth: true,
      },
      {
        key: 'vid_demo_0008',
        name: 'walkthrough.mp4',
        isImage: false,
        isVideo: true,
        mime: 'video/mp4',
        size: 5_200_000,
        uri: `${SERVER}/api/files/vid_demo_0008`,
        needsAuth: true,
      },
    ],
  },
  // Index 4 (45d ago): HTML code file + recalled message should be skipped
  {
    key: 'msg_45d_html',
    replyText: '旧版原型页',
    sentSenderName: '我',
    sentIsCurrentUser: true,
    replySenderName: 'TM门户鸽',
    createdAt: D45_AGO,
    replyAttachments: [
      {
        key: 'file_html_0009',
        name: 'prototype.html',
        isImage: false,
        mime: 'text/html',
        size: 16_384,
        uri: `${SERVER}/api/files/file_html_0009`,
        needsAuth: true,
      },
    ],
  },
  {
    key: 'msg_recalled',
    sentText: 'https://should-not-appear.example.com',
    sentSenderName: '我',
    sentIsCurrentUser: true,
    replySenderName: 'TM门户鸽',
    createdAt: D1_AGO,
    recalled: true,
    sentAttachments: [
      { key: 'file_recalled_0010', name: 'recalled.pptx', isImage: false, size: 1000 },
    ],
  },
];

{
  const index = extractChatSearchIndex({
    messages: sampleMessages,
    serverUrl: SERVER,
    peerAlias: 'TM门户鸽',
  });

  // 8 unique non-image, non-video files:
  // Q4季度汇报.pptx, Q4汇报终版.pdf, 需求评审说明.docx, 指标统计.xlsx, slides-draft.pptx (local-only), README.md, deploy.txt, prototype.html
  // Excluded: msg_text_only (no files), feishu-ref.png (image), walkthrough.mp4 (video), recalled.pptx (recalled)
  ck('空搜索直出全部 8 张去重文件卡（含 #6012 本机直传，排除纯正文/图片/视频/撤回）',
    index.files.length === 8
    && index.files[0]!.name === 'Q4季度汇报.pptx'
    && index.files.some(f => f.name === 'slides-draft.pptx' && f.localOnly === true && f.localRelPath === '.anet/local-attachments/slides-draft.pptx')
    && !index.files.some(f => f.messageKey === 'msg_text_only')
    && !index.files.some(f => f.name === 'feishu-ref.png' || f.name === 'walkthrough.mp4' || f.name === 'recalled.pptx'), index.files.map(f => f.name));

  ck('图片/视频 Tab 准确抽取 PNG 图片与 MP4 视频，按时间倒序',
    index.media.length === 2
    && index.media[0]!.name === 'feishu-ref.png' && index.media[0]!.kind === 'image'
    && index.media[1]!.name === 'walkthrough.mp4' && index.media[1]!.kind === 'video', index.media);

  ck('链接 Tab 仅抽取外部链接（排除 /api/files/ 与撤回消息），按时间倒序',
    index.links.length === 2
    && index.links[0]!.url === 'https://board.example.com/q4'
    && index.links[1]!.url === 'https://release.example.com/v2', index.links);

  // 搜索 "ppt" 仅命中 .pptx 文件卡，绝不混入正文 "帮我找一下上次生成的 ppt 汇报文件"
  const pptQueryHits = filterChatSearchFiles(index.files, { query: 'ppt', fileType: 'all', sender: 'all', timeRange: 'all', nowMs: NOW });
  ck('搜 ppt 精准命中 2 个 .pptx 文件（含本机直传），绝不命中纯正文',
    pptQueryHits.length === 2
    && pptQueryHits.every(f => f.name.toLowerCase().includes('.pptx'))
    && pptQueryHits.every(f => f.messageKey !== 'msg_text_only'), pptQueryHits.map(f => f.name));

  // 类型筛选：PPT / Word / PDF / 表格 / 文档与代码
  ck('类型筛选准确覆盖 PPT / Word / PDF / 表格 / 文档与代码',
    filterChatSearchFiles(index.files, { query: '', fileType: 'ppt', sender: 'all', timeRange: 'all', nowMs: NOW }).length === 2
    && filterChatSearchFiles(index.files, { query: '', fileType: 'doc', sender: 'all', timeRange: 'all', nowMs: NOW }).length === 1
    && filterChatSearchFiles(index.files, { query: '', fileType: 'pdf', sender: 'all', timeRange: 'all', nowMs: NOW }).length === 1
    && filterChatSearchFiles(index.files, { query: '', fileType: 'xls', sender: 'all', timeRange: 'all', nowMs: NOW }).length === 1
    && filterChatSearchFiles(index.files, { query: '', fileType: 'code', sender: 'all', timeRange: 'all', nowMs: NOW }).length === 3);

  // 发送方筛选：我 / 对方
  const mineFiles = filterChatSearchFiles(index.files, { query: '', fileType: 'all', sender: 'me', timeRange: 'all', nowMs: NOW });
  const peerFiles = filterChatSearchFiles(index.files, { query: '', fileType: 'all', sender: 'other', timeRange: 'all', nowMs: NOW });
  ck('发送方筛选准确区分 我（3 个）与 对方（5 个）',
    mineFiles.length === 3 && mineFiles.every(f => f.isCurrentUser)
    && peerFiles.length === 5 && peerFiles.every(f => !f.isCurrentUser), { mine: mineFiles.length, peer: peerFiles.length });

  // 时间筛选：近 7 天 / 近 30 天
  const files7d = filterChatSearchFiles(index.files, { query: '', fileType: 'all', sender: 'all', timeRange: '7d', nowMs: NOW });
  const files30d = filterChatSearchFiles(index.files, { query: '', fileType: 'all', sender: 'all', timeRange: '30d', nowMs: NOW });
  ck('时间筛选准确过滤近 7 天（5 个）与近 30 天（7 个，排除 45 天前 HTML）',
    files7d.length === 5 && files30d.length === 7 && !files30d.some(f => f.name === 'prototype.html'),
    { d7: files7d.length, d30: files30d.length });

  // 媒体与链接筛选
  ck('图片/视频支持发送方与时间筛选；链接支持域名/URL 搜索与时间筛选',
    filterChatSearchMedia(index.media, { query: '', sender: 'me', timeRange: '7d', nowMs: NOW }).length === 1
    && filterChatSearchMedia(index.media, { query: 'mp4', sender: 'all', timeRange: 'all', nowMs: NOW }).length === 1
    && filterChatSearchLinks(index.links, { query: 'board', sender: 'all', timeRange: '7d', nowMs: NOW }).length === 1
    && filterChatSearchLinks(index.links, { query: '', sender: 'all', timeRange: '7d', nowMs: NOW }).length === 1);
}

// ── 4. Fallback markdown extraction when pre-extracted attachment arrays are omitted ──
{
  const mdOnly = extractChatSearchIndex({
    messages: [{
      key: 'msg_md_fallback',
      replyText: '已导出 [2026复盘.pptx](/api/files/abc123456789) 和 [2026复盘.pptx](https://y.vansin.top/api/files/abc123456789)',
      sentSenderName: '我',
      sentIsCurrentUser: true,
      replySenderName: 'TM门户鸽',
      createdAt: D1_AGO,
    }],
    serverUrl: SERVER,
    peerAlias: 'TM门户鸽',
  });
  ck('无结构化附件时自动从 Markdown 文件链接兜底抽取并按 fileId 去重',
    mdOnly.files.length === 1 && mdOnly.files[0]!.name === '2026复盘.pptx' && mdOnly.files[0]!.fileId === 'abc123456789', mdOnly.files);
}

// ── 5. Date formatting, ChatInfo shortcut & bilingual i18n/wiring guards ──
{
  const sameYearZh = formatSearchItemDate('2026-12-03 10:00:00', NOW, 'zh');
  const prevYearZh = formatSearchItemDate('2025-12-03 10:00:00', NOW, 'zh');
  const sameYearEn = formatSearchItemDate('2026-12-03 10:00:00', NOW, 'en');
  ck('formatSearchItemDate formats concise Feishu-style dates in zh and en',
    sameYearZh === '12月3日' && prevYearZh === '2025年12月3日' && sameYearEn.includes('Dec 3'),
    { sameYearZh, prevYearZh, sameYearEn });

  const infoWithFiles = chatInfoGroups({
    alias: 'TM门户鸽',
    canOpenNode: true,
    hasRulesTarget: false,
    skillsCapable: false,
    secretsCapable: false,
    searchFiles: true,
  }).flat();
  ck('ChatInfoPanel supports searchFiles shortcut row directly below search',
    infoWithFiles.some(r => r.key === 'searchFiles' && r.kind === 'link'));

  setLanguagePreference('zh');
  const zhTabFiles = t('chat.search.tab.files');
  const zhInfoFiles = t('chat.info.searchFiles');
  setLanguagePreference('en');
  const enTabFiles = t('chat.search.tab.files');
  const enInfoFiles = t('chat.info.searchFiles');
  setLanguagePreference('zh');
  ck('bilingual i18n keys exist for multi-tab search & ChatInfo shortcut',
    zhTabFiles === '文件' && zhInfoFiles === '查找聊天文件'
    && enTabFiles === 'Files' && !/[\u4e00-\u9fff]/.test(enInfoFiles));

  const root = join(import.meta.dir, '..');
  const chatSrc = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const panelSrc = readFileSync(join(root, 'src/ChatSearchPanel.tsx'), 'utf8');
  const webThumbSrc = readFileSync(join(root, 'src/AuthedWebThumb.tsx'), 'utf8');
  const nativeThumbSrc = readFileSync(join(root, 'src/AuthedThumb.tsx'), 'utf8');
  ck('ChatScreen wires ChatSearchPanel, searchFiles ChatInfo shortcut, and openSearch tab handoff',
    chatSrc.includes('<ChatSearchPanel')
    && chatSrc.includes('searchFiles: true')
    && chatSrc.includes("case 'searchFiles':")
    && panelSrc.includes('chat-search-tab-${tab}')
    && panelSrc.includes("'files'")
    && panelSrc.includes("'media'")
    && panelSrc.includes("'links'")
    && panelSrc.includes('chat-search-file-card'));

  // #6038 polish 1: Media grid thumbnails fill the square cell with cover cropping (not fixed 84x84 compact)
  const webThumbCall = panelSrc.match(/<AuthedWebThumb[\s\S]*?\/>/)?.[0] ?? '';
  const nativeThumbCall = panelSrc.match(/<AuthedThumb[\s\S]*?\/>/)?.[0] ?? '';
  ck('media grid passes fill (not compact 84x84) to AuthedWebThumb and AuthedThumb with 100% cover styles',
    /\bfill\b/.test(webThumbCall) && !/\bcompact\b/.test(webThumbCall)
    && /\bfill\b/.test(nativeThumbCall) && !/\bcompact\b/.test(nativeThumbCall)
    && webThumbSrc.includes('fill?: boolean')
    && webThumbSrc.includes("width: '100%'")
    && webThumbSrc.includes("height: '100%'")
    && webThumbSrc.includes('resizeMode="cover"')
    && webThumbSrc.includes('compact: { width: 84, height: 84')
    && nativeThumbSrc.includes('fill?: boolean')
    && nativeThumbSrc.includes("width: '100%'")
    && nativeThumbSrc.includes("height: '100%'")
    && nativeThumbSrc.includes('compactThumb: { width: 84, height: 84'),
    { webThumbCall, nativeThumbCall });

  // #6038 polish 2: Non-message tabs auto-close search panel on locate (desktop + mobile) without resetting scroll, while Messages tab keeps panel open
  const locateMediaFn = chatSrc.match(/const locateSearchMediaMessage = \(key: string\) => \{[\s\S]*?\};/)?.[0] ?? '';
  const locateHitFn = chatSrc.match(/const locateHit = \(i: number\) => \{[\s\S]*?\};/)?.[0] ?? '';
  ck('locateSearchMediaMessage clears savedOffsetRef, auto-closes search on all platforms, and locates target without breaking Messages tab stepping',
    locateMediaFn.includes('savedOffsetRef.current = null')
    && locateMediaFn.includes('closeSearch()')
    && !locateMediaFn.includes('if (!desktop)')
    && locateMediaFn.indexOf('savedOffsetRef.current = null') < locateMediaFn.indexOf('closeSearch()')
    && locateMediaFn.includes('locateKey(key)')
    && locateHitFn.includes('locateKey(hit.key)')
    && !locateHitFn.includes('closeSearch()'),
    { locateMediaFn, locateHitFn });
}

console.log(`${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
