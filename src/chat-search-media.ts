// #6038 — 聊天「搜索会话内容」飞书同款多 Tab（消息 / 文件 / 图片视频 / 链接）纯逻辑模块
// 纯 TypeScript，零 react-native 依赖，供 bun/node 直接单测与跨端共用。

import {
  extractSameOriginHubFileId,
  normalizeMimeType,
  parseAttachmentRefs,
  parseMetaAttachmentRefs,
  parseMetaReplyAttachmentRefs,
} from './attachment-display';
import { filePresentation, type FileCategory } from './attachment-file-model';
import { extOf, mimeFromName } from './attach-download';
import { normalizeQuery } from './chat-search';
import { parseHubTimestampMs } from './chat-waiting-stage';
import { isSyntheticLocalFileId } from './local-node-attachments';

export type ChatSearchTab = 'messages' | 'files' | 'media' | 'links';
export type FileTypeFilter = 'all' | 'ppt' | 'doc' | 'pdf' | 'xls' | 'code';
export type SenderFilter = 'all' | 'me' | 'other' | `sender:${string}`;
export type TimeRangeFilter = 'all' | '7d' | '30d';

export interface ChatSearchAttachmentInput {
  key: string;
  name: string;
  isImage: boolean;
  isVideo?: boolean;
  isAudio?: boolean;
  uri?: string;
  needsAuth?: boolean;
  mime?: string;
  size?: number;
  localRelPath?: string;
  localOnly?: boolean;
  localNodeId?: string;
}

export interface ChatSearchSourceMessage {
  key: string;
  sentText?: string;
  replyText?: string;
  metaJson?: unknown;
  sentAttachments?: readonly ChatSearchAttachmentInput[];
  replyAttachments?: readonly ChatSearchAttachmentInput[];
  sentSenderName: string;
  sentIsCurrentUser: boolean;
  replySenderName: string;
  createdAt?: string;
  replyCreatedAt?: string;
  recalled?: boolean;
}

export interface ChatSearchFileBadge {
  glyph: string;
  bg: string;
  darkBg: string;
}

export interface ChatSearchFileItem {
  id: string;
  dedupeKey: string;
  messageKey: string;
  fileId: string;
  name: string;
  mime?: string;
  size?: number;
  uri?: string;
  needsAuth?: boolean;
  localRelPath?: string;
  localOnly?: boolean;
  localNodeId?: string;
  isAudio?: boolean;
  senderName: string;
  isCurrentUser: boolean;
  createdAt?: string;
  createdAtMs: number | null;
  category: FileCategory;
  typeGroup: Exclude<FileTypeFilter, 'all'> | 'other';
  badge: ChatSearchFileBadge;
}

export interface ChatSearchMediaItem {
  id: string;
  dedupeKey: string;
  messageKey: string;
  fileId: string;
  name: string;
  kind: 'image' | 'video';
  mime?: string;
  size?: number;
  uri?: string;
  needsAuth?: boolean;
  localRelPath?: string;
  localOnly?: boolean;
  localNodeId?: string;
  senderName: string;
  isCurrentUser: boolean;
  createdAt?: string;
  createdAtMs: number | null;
}

export interface ChatSearchLinkItem {
  id: string;
  messageKey: string;
  url: string;
  domain: string;
  title: string;
  senderName: string;
  isCurrentUser: boolean;
  createdAt?: string;
  createdAtMs: number | null;
}

export interface ChatSearchMediaIndex {
  files: ChatSearchFileItem[];
  media: ChatSearchMediaItem[];
  links: ChatSearchLinkItem[];
  senders: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|heic|heif|avif|bmp|ico)$/i;
const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|avi|m4v|flv|wmv|3gp)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|flac|ogg|opus|wma|aiff)$/i;
const HUB_FILE_PATH_RE = /\/api\/files\/[A-Za-z0-9_-]{8,64}(?:[/?#]|$)/i;

const isImageFile = (name: string, mime?: string): boolean =>
  normalizeMimeType(mime).startsWith('image/') || IMAGE_EXT_RE.test(name);

const isVideoFile = (name: string, mime?: string): boolean =>
  normalizeMimeType(mime).startsWith('video/') || VIDEO_EXT_RE.test(name);

const isAudioFile = (name: string, mime?: string): boolean =>
  normalizeMimeType(mime).startsWith('audio/') || AUDIO_EXT_RE.test(name);

/** Feishu-style crisp rounded color icon badge for chat file cards (#6038). */
export function fileBadgeFor(name: string, mime = ''): ChatSearchFileBadge {
  const pres = filePresentation(name, mime);
  switch (pres.kind) {
    case 'ppt':
      return { glyph: 'P', bg: '#EA580C', darkBg: '#C2410C' };
    case 'doc':
      return { glyph: 'W', bg: '#2563EB', darkBg: '#1D4ED8' };
    case 'pdf':
      return { glyph: 'PDF', bg: '#DC2626', darkBg: '#B91C1C' };
    case 'xls':
      return { glyph: 'X', bg: '#16A34A', darkBg: '#15803D' };
    case 'md':
      return { glyph: 'MD', bg: '#3B82F6', darkBg: '#2563EB' };
    case 'txt':
      return { glyph: 'T', bg: '#64748B', darkBg: '#475569' };
    case 'code':
      return { glyph: '</>', bg: '#0284C7', darkBg: '#0369A1' };
    case 'zip':
      return { glyph: 'ZIP', bg: '#9333EA', darkBg: '#7E22CE' };
    case 'audio':
      return { glyph: '♪', bg: '#7C3AED', darkBg: '#6D28D9' };
    default:
      return { glyph: 'F', bg: '#64748B', darkBg: '#475569' };
  }
}

export function fileTypeGroupFor(category: FileCategory): Exclude<FileTypeFilter, 'all'> | 'other' {
  if (category === 'ppt') return 'ppt';
  if (category === 'doc') return 'doc';
  if (category === 'pdf') return 'pdf';
  if (category === 'xls') return 'xls';
  if (category === 'code' || category === 'md' || category === 'txt') return 'code';
  return 'other';
}

function dedupeKeyForAttachment(att: ChatSearchAttachmentInput): string {
  if (att.localRelPath && att.localNodeId && (att.localOnly || isSyntheticLocalFileId(att.key))) {
    return `local:${att.localNodeId}:${att.localRelPath}`;
  }
  if (att.key && !isSyntheticLocalFileId(att.key)) {
    return `id:${att.key}`;
  }
  if (att.uri) return `uri:${att.uri}`;
  return `name:${att.name}:${att.size ?? ''}`;
}

function fallbackAttachmentsFromRaw(
  metaJson: unknown,
  text: string | undefined,
  serverUrl: string,
  kind: 'sent' | 'reply',
): ChatSearchAttachmentInput[] {
  const out: ChatSearchAttachmentInput[] = [];
  const seen = new Set<string>();
  const pushRef = (ref: {
    fileId: string;
    name: string;
    mime?: string;
    size?: number;
    localRelPath?: string;
    localOnly?: boolean;
    localNodeId?: string;
  }) => {
    const key = ref.fileId;
    if (seen.has(key)) return;
    seen.add(key);
    const resolvedMime = ref.mime || mimeFromName(ref.name);
    const hasHubFile = !ref.localOnly && !isSyntheticLocalFileId(key);
    out.push({
      key,
      name: ref.name,
      isImage: isImageFile(ref.name, resolvedMime),
      isVideo: isVideoFile(ref.name, resolvedMime),
      isAudio: isAudioFile(ref.name, resolvedMime),
      uri: hasHubFile && serverUrl ? `${serverUrl.replace(/\/+$/, '')}/api/files/${key}` : undefined,
      needsAuth: hasHubFile ? true : undefined,
      mime: resolvedMime,
      size: ref.size,
      localRelPath: ref.localRelPath,
      localOnly: ref.localOnly,
      localNodeId: ref.localNodeId,
    });
  };
  const metaRefs = kind === 'reply' ? parseMetaReplyAttachmentRefs(metaJson) : parseMetaAttachmentRefs(metaJson);
  for (const r of metaRefs) pushRef(r);
  if (text) {
    for (const r of parseAttachmentRefs(text, serverUrl)) pushRef(r);
  }
  return out;
}

function trimTrailingUrlPunctuation(raw: string): string {
  let url = raw.trim();
  while (url.length > 0) {
    const last = url[url.length - 1]!;
    if (/[.,;:!?'"」』】）》\]]/.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) ?? []).length;
      const closes = (url.match(/\)/g) ?? []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
}

function parseExternalHttpUrl(raw: string, serverUrl?: string): { url: string; domain: string } | null {
  const cleaned = trimTrailingUrlPunctuation(raw);
  if (!/^https?:\/\//i.test(cleaned)) return null;
  if (extractSameOriginHubFileId(cleaned, serverUrl) !== null) return null;
  if (HUB_FILE_PATH_RE.test(cleaned)) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return { url: cleaned, domain: parsed.hostname.replace(/^www\./i, '') };
  } catch {
    return null;
  }
}

/**
 * Extracts external `http(s)://` links from chat text while excluding internal `/api/files/` links
 * and markdown images so Links never duplicate Files/Media.
 */
export function extractExternalLinks(
  text: string,
  serverUrl?: string,
): Array<{ url: string; title: string; domain: string }> {
  if (!text || !text.includes('http')) return [];
  const out: Array<{ url: string; title: string; domain: string }> = [];
  const byUrl = new Map<string, number>();

  const push = (url: string, domain: string, title?: string) => {
    const cleanTitle = (title ?? '').replace(/\s+/g, ' ').trim();
    const existingIdx = byUrl.get(url);
    if (existingIdx !== undefined) {
      if (cleanTitle && out[existingIdx]!.title === out[existingIdx]!.domain) {
        out[existingIdx] = { ...out[existingIdx]!, title: cleanTitle };
      }
      return;
    }
    byUrl.set(url, out.length);
    out.push({ url, domain, title: cleanTitle || domain });
  };

  // 1. Markdown links [title](https://...) — skip images ![alt](...)
  const mdLinkRe = /(!?)\[([^\]]*)\]\((https?:\/\/[^\s<>]+)\)/gi;
  let strippedForBare = text;
  for (const m of text.matchAll(mdLinkRe)) {
    const isImg = m[1] === '!';
    const rawTarget = m[3] ?? '';
    const parsed = parseExternalHttpUrl(rawTarget, serverUrl);
    if (parsed && !isImg) {
      push(parsed.url, parsed.domain, m[2]);
    }
    if (m[0]) {
      strippedForBare = strippedForBare.replace(m[0], ' ');
    }
  }

  // 2. Bare http(s):// URLs
  const bareUrlRe = /https?:\/\/[^\s<>"'`「」『』【】（）,;，；。：]+/gi;
  for (const m of strippedForBare.matchAll(bareUrlRe)) {
    const parsed = parseExternalHttpUrl(m[0], serverUrl);
    if (parsed) {
      push(parsed.url, parsed.domain);
    }
  }

  return out;
}

/**
 * Extracts deduplicated Files, Images/Videos, and External Links across the current conversation.
 * Expects messages ordered newest → oldest (matching ChatScreen's inverted list).
 */
export function extractChatSearchIndex(input: {
  messages: readonly ChatSearchSourceMessage[];
  serverUrl: string;
  peerAlias: string;
}): ChatSearchMediaIndex {
  const files: ChatSearchFileItem[] = [];
  const media: ChatSearchMediaItem[] = [];
  const links: ChatSearchLinkItem[] = [];
  const seenFiles = new Set<string>();
  const seenMedia = new Set<string>();
  const seenLinks = new Set<string>();
  const senderSet = new Set<string>();

  const ingestAttachments = (
    list: readonly ChatSearchAttachmentInput[],
    meta: { messageKey: string; senderName: string; isCurrentUser: boolean; createdAt?: string; createdAtMs: number | null },
  ) => {
    for (const att of list) {
      const name = (att.name ?? '').trim();
      if (!name) continue;
      const mime = att.mime || mimeFromName(name);
      const isImg = att.isImage || isImageFile(name, mime);
      const isVid = Boolean(att.isVideo) || isVideoFile(name, mime);
      const dedupeKey = dedupeKeyForAttachment(att);

      if (isImg || isVid) {
        if (seenMedia.has(dedupeKey)) continue;
        seenMedia.add(dedupeKey);
        senderSet.add(meta.senderName);
        media.push({
          id: `${meta.messageKey}::media::${dedupeKey}`,
          dedupeKey,
          messageKey: meta.messageKey,
          fileId: att.key,
          name,
          kind: isVid ? 'video' : 'image',
          mime,
          size: att.size,
          uri: att.uri,
          needsAuth: att.needsAuth,
          localRelPath: att.localRelPath,
          localOnly: att.localOnly,
          localNodeId: att.localNodeId,
          senderName: meta.senderName,
          isCurrentUser: meta.isCurrentUser,
          createdAt: meta.createdAt,
          createdAtMs: meta.createdAtMs,
        });
        continue;
      }

      if (seenFiles.has(dedupeKey)) continue;
      seenFiles.add(dedupeKey);
      senderSet.add(meta.senderName);
      const pres = filePresentation(name, mime);
      files.push({
        id: `${meta.messageKey}::file::${dedupeKey}`,
        dedupeKey,
        messageKey: meta.messageKey,
        fileId: att.key,
        name,
        mime,
        size: att.size,
        uri: att.uri,
        needsAuth: att.needsAuth,
        localRelPath: att.localRelPath,
        localOnly: att.localOnly,
        localNodeId: att.localNodeId,
        isAudio: Boolean(att.isAudio) || pres.kind === 'audio',
        senderName: meta.senderName,
        isCurrentUser: meta.isCurrentUser,
        createdAt: meta.createdAt,
        createdAtMs: meta.createdAtMs,
        category: pres.kind,
        typeGroup: fileTypeGroupFor(pres.kind),
        badge: fileBadgeFor(name, mime),
      });
    }
  };

  const ingestLinks = (
    text: string | undefined,
    meta: { messageKey: string; senderName: string; isCurrentUser: boolean; createdAt?: string; createdAtMs: number | null },
  ) => {
    if (!text) return;
    for (const link of extractExternalLinks(text, input.serverUrl)) {
      const dedupeKey = `${meta.messageKey}::${link.url}`;
      if (seenLinks.has(dedupeKey)) continue;
      seenLinks.add(dedupeKey);
      senderSet.add(meta.senderName);
      links.push({
        id: `${dedupeKey}::${links.length}`,
        messageKey: meta.messageKey,
        url: link.url,
        domain: link.domain,
        title: link.title,
        senderName: meta.senderName,
        isCurrentUser: meta.isCurrentUser,
        createdAt: meta.createdAt,
        createdAtMs: meta.createdAtMs,
      });
    }
  };

  for (const msg of input.messages) {
    if (msg.recalled) continue;
    const replyTime = msg.replyCreatedAt ?? msg.createdAt;
    const replyMeta = {
      messageKey: msg.key,
      senderName: msg.replySenderName || input.peerAlias,
      isCurrentUser: false,
      createdAt: replyTime,
      createdAtMs: parseHubTimestampMs(replyTime),
    };
    const sentMeta = {
      messageKey: msg.key,
      senderName: msg.sentSenderName,
      isCurrentUser: msg.sentIsCurrentUser,
      createdAt: msg.createdAt,
      createdAtMs: parseHubTimestampMs(msg.createdAt),
    };

    // Within one task pair, reply arrived after prompt → ingest reply first so newest-first order holds.
    const replyAtts = msg.replyAttachments !== undefined
      ? msg.replyAttachments
      : fallbackAttachmentsFromRaw(msg.metaJson, msg.replyText, input.serverUrl, 'reply');
    if (replyAtts.length) ingestAttachments(replyAtts, replyMeta);
    ingestLinks(msg.replyText, replyMeta);

    const sentAtts = msg.sentAttachments !== undefined
      ? msg.sentAttachments
      : fallbackAttachmentsFromRaw(msg.metaJson, msg.sentText, input.serverUrl, 'sent');
    if (sentAtts.length) ingestAttachments(sentAtts, sentMeta);
    ingestLinks(msg.sentText, sentMeta);
  }

  return {
    files,
    media,
    links,
    senders: Array.from(senderSet),
  };
}

function matchesSender(item: { senderName: string; isCurrentUser: boolean }, filter: SenderFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'me') return item.isCurrentUser;
  if (filter === 'other') return !item.isCurrentUser;
  if (filter.startsWith('sender:')) return item.senderName === filter.slice('sender:'.length);
  return true;
}

function matchesTimeRange(createdAtMs: number | null, range: TimeRangeFilter, nowMs: number): boolean {
  if (range === 'all') return true;
  if (createdAtMs === null) return false;
  const maxAge = range === '7d' ? 7 * DAY_MS : 30 * DAY_MS;
  return nowMs - createdAtMs <= maxAge;
}

/** Filters files by filename/extension query (empty query returns ALL), file type, sender, and time range. */
export function filterChatSearchFiles(
  items: readonly ChatSearchFileItem[],
  opts: {
    query: string;
    fileType: FileTypeFilter;
    sender: SenderFilter;
    timeRange: TimeRangeFilter;
    nowMs?: number;
  },
): ChatSearchFileItem[] {
  const nowMs = opts.nowMs ?? Date.now();
  const q = normalizeQuery(opts.query);
  const terms = q ? q.split(' ') : [];

  return items.filter(item => {
    if (opts.fileType !== 'all' && item.typeGroup !== opts.fileType) return false;
    if (!matchesSender(item, opts.sender)) return false;
    if (!matchesTimeRange(item.createdAtMs, opts.timeRange, nowMs)) return false;
    if (!terms.length) return true;
    const ext = extOf(item.name).toLowerCase();
    const hay = `${item.name.toLowerCase()} ${ext} ${item.category}`;
    return terms.every(term => hay.includes(term));
  });
}

/** Filters images/videos by filename query (empty query returns ALL), sender, and time range. */
export function filterChatSearchMedia(
  items: readonly ChatSearchMediaItem[],
  opts: {
    query: string;
    sender: SenderFilter;
    timeRange: TimeRangeFilter;
    nowMs?: number;
  },
): ChatSearchMediaItem[] {
  const nowMs = opts.nowMs ?? Date.now();
  const q = normalizeQuery(opts.query);
  const terms = q ? q.split(' ') : [];

  return items.filter(item => {
    if (!matchesSender(item, opts.sender)) return false;
    if (!matchesTimeRange(item.createdAtMs, opts.timeRange, nowMs)) return false;
    if (!terms.length) return true;
    const hay = `${item.name.toLowerCase()} ${item.kind}`;
    return terms.every(term => hay.includes(term));
  });
}

/** Filters external links by title/domain/url query (empty query returns ALL), sender, and time range. */
export function filterChatSearchLinks(
  items: readonly ChatSearchLinkItem[],
  opts: {
    query: string;
    sender: SenderFilter;
    timeRange: TimeRangeFilter;
    nowMs?: number;
  },
): ChatSearchLinkItem[] {
  const nowMs = opts.nowMs ?? Date.now();
  const q = normalizeQuery(opts.query);
  const terms = q ? q.split(' ') : [];

  return items.filter(item => {
    if (!matchesSender(item, opts.sender)) return false;
    if (!matchesTimeRange(item.createdAtMs, opts.timeRange, nowMs)) return false;
    if (!terms.length) return true;
    const hay = `${item.title.toLowerCase()} ${item.domain.toLowerCase()} ${item.url.toLowerCase()}`;
    return terms.every(term => hay.includes(term));
  });
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** Concise Feishu-style date formatting (e.g. `12月3日` / `Dec 3`, includes year only when different). */
export function formatSearchItemDate(
  raw: string | undefined,
  nowMs: number = Date.now(),
  lang: 'zh' | 'en' = 'zh',
): string {
  const ms = parseHubTimestampMs(raw);
  if (ms === null) return '';
  const d = new Date(ms);
  const now = new Date(nowMs);
  const sameYear = d.getFullYear() === now.getFullYear();
  if (lang === 'en') {
    const md = `${EN_MONTHS[d.getMonth()]} ${d.getDate()}`;
    return sameYear ? md : `${md}, ${d.getFullYear()}`;
  }
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return sameYear ? md : `${d.getFullYear()}年${md}`;
}
