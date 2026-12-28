// #6038 — 飞书同款聊天搜索多 Tab 面板（消息 / 文件 / 图片视频 / 链接 + 轻量筛选 + 高密度文件卡直查）。
import { useChatTheme, chatStyles } from './chat-theme';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text, TextInput } from './ui-text';
import { openExternal } from './open-external';
import { Ionicons } from './icons';
import { colors as appColors, onThemeChange, radius, spacing, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import type { HubConfig } from './api';
import type { SearchHit, ChatSearchState } from './chat-search';
import { matchCountLabel } from './chat-search';
import {
  filterChatSearchFiles,
  filterChatSearchLinks,
  filterChatSearchMedia,
  formatSearchItemDate,
  type ChatSearchFileItem,
  type ChatSearchLinkItem,
  type ChatSearchMediaIndex,
  type ChatSearchMediaItem,
  type ChatSearchTab,
  type FileTypeFilter,
  type SenderFilter,
  type TimeRangeFilter,
} from './chat-search-media';
import { formatFileSize } from './attachment-file-model';
import { attachmentCacheScope } from './attach-download';
import { appFetch } from './app-fetch';
import { downloadAuthedBytes, isTauriDesktop, revealInFolder, saveBrowserDownload, saveToDownloads } from './desktop-download';
import { harmonyDownloadFile, harmonyOpenLocalFile, hasHarmonyFileBridge } from './harmony-bridge';
import {
  isLocalOpenBlockedByName,
  isSyntheticLocalFileId,
  openLocalNodeFile,
  revealLocalNodeFile,
  type LocalNodeFileRef,
} from './local-node-attachments';
import { downloadEta, formatEta } from './download-eta';
import { runDownloadJob } from './download-jobs';
import { useDownloadJob } from './use-download-job';
import AuthedThumb, { downloadAndShareNativeAttachment } from './AuthedThumb';
import AuthedWebThumb from './AuthedWebThumb';
import { ChatMetaLine } from './ChatTimeText';
import { localizedChatHeader as formatChatHeader } from './i18n-chat-time';
import { fullTextTitleRef } from './full-text-title';
import { viewerImageFor, type ViewerImage } from './image-viewer-model';

export interface ChatSearchPanelProps {
  cfg: HubConfig;
  alias: string;
  desktop: boolean;
  pointer: boolean;
  activeTab: ChatSearchTab;
  onChangeTab: (tab: ChatSearchTab) => void;
  query: string;
  onChangeQuery: (q: string) => void;
  inputRef: RefObject<TextInput | null>;
  onClose: () => void;
  // Message tab state
  searchState: ChatSearchState;
  searchHits: SearchHit[];
  searchCurrent: number;
  onStepSearch: (dir: 'older' | 'newer') => void;
  onLocateHit: (index: number) => void;
  onRetrySearchOlder: () => void;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  reachedSearchLimit: boolean;
  loadedCount: number;
  // Media/Files/Links index & actions
  mediaIndex: ChatSearchMediaIndex;
  resolveLocalFile: (att: { localRelPath?: string; localNodeId?: string; localOnly?: boolean }) => LocalNodeFileRef | undefined;
  onLocateMessage: (messageKey: string) => void;
  onOpenImageViewer: (gallery: ViewerImage[], key: string, resolvedUri?: string) => void;
  renderSearchHitMeta?: (hit: SearchHit) => ReactNode;
}

type OpenFilterMenu = 'type' | 'sender' | 'time' | null;

const TABS: readonly ChatSearchTab[] = ['messages', 'files', 'media', 'links'];
const FILE_TYPES: readonly FileTypeFilter[] = ['all', 'ppt', 'doc', 'pdf', 'xls', 'code'];
const TIME_RANGES: readonly TimeRangeFilter[] = ['all', '7d', '30d'];

function SearchFileCardRow({
  item,
  cfg,
  localFile,
  language,
  onLocate,
}: {
  item: ChatSearchFileItem;
  cfg: HubConfig;
  localFile?: LocalNodeFileRef;
  language: 'zh' | 'en';
  onLocate: () => void;
}) {
  const { colors, mode: chatMode } = useChatTheme();
  const styles = useStyles(appStyles);
  const { t } = useTranslation();
  const busy = useRef(false);
  const [localNote, setLocalNote] = useState<string | null>(null);
  const [localFallback, setLocalFallback] = useState(false);
  const activeLocal = localFile && !localFallback ? localFile : undefined;
  const hasHubCopy = Boolean(item.uri && !isSyntheticLocalFileId(item.fileId));
  const harmony = hasHarmonyFileBridge();
  const jobKey = Platform.OS === 'web'
    ? `desktop|${attachmentCacheScope(item.uri || item.name, cfg.token)}`
    : `native|${attachmentCacheScope(cfg.serverUrl, cfg.token)}|${item.fileId}`;
  const job = useDownloadJob(jobKey);

  const openOrDownload = async () => {
    if (busy.current || job?.kind === 'downloading') return;
    busy.current = true;
    setLocalNote(null);
    try {
      if (activeLocal) {
        const blocked = isLocalOpenBlockedByName(item.name) || isLocalOpenBlockedByName(activeLocal.relPath);
        const res = blocked
          ? await revealLocalNodeFile(activeLocal.cfg, activeLocal.nodeId, activeLocal.relPath)
          : await openLocalNodeFile(activeLocal.cfg, activeLocal.nodeId, activeLocal.relPath);
        if (!res.matched || (!res.ok && !res.exists)) {
          if (hasHubCopy && item.uri) {
            setLocalFallback(true);
            return;
          }
          setLocalNote(res.matched ? (res.message ?? t('chat.file.localOnlyRemote')) : t('chat.file.localOnlyRemote'));
          return;
        }
        if (!res.ok && res.blockedReason === 'executable') {
          await revealLocalNodeFile(activeLocal.cfg, activeLocal.nodeId, activeLocal.relPath);
        } else if (!res.ok && res.message) {
          setLocalNote(res.message);
        }
        return;
      }

      if (!hasHubCopy || !item.uri) {
        setLocalNote(t('chat.file.localOnlyRemote'));
        return;
      }

      if (Platform.OS !== 'web') {
        await downloadAndShareNativeAttachment({
          serverUrl: cfg.serverUrl,
          token: cfg.token,
          fileId: item.fileId,
          name: item.name,
          mime: item.mime,
          size: item.size,
        });
        return;
      }

      if (job?.kind === 'done' && job.result) {
        if (harmony) await harmonyOpenLocalFile({ path: job.result, fileName: item.name, mimeType: item.mime });
        else await revealInFolder(job.result);
        return;
      }

      await runDownloadJob(jobKey, async (report) => {
        if (harmony) {
          return harmonyDownloadFile({ url: item.uri!, token: cfg.token, fileName: item.name, mimeType: item.mime, mode: 'open' });
        }
        const startedAt = Date.now();
        let lastPaint = 0;
        const onProgress = (received: number, total?: number) => {
          const now = Date.now();
          if (now - lastPaint < 400 && received !== total) return;
          lastPaint = now;
          const { percent, etaSeconds } = downloadEta(received, total ?? item.size, now - startedAt);
          const eta = formatEta(etaSeconds);
          report(percent !== null && eta ? `${percent}% · ${eta}` : (eta || undefined));
        };
        const bytes = await downloadAuthedBytes(appFetch, item.uri!, cfg.token, onProgress);
        if (isTauriDesktop()) return saveToDownloads(item.name, bytes, null);
        saveBrowserDownload(bytes, item.name, item.mime);
        return '';
      });
    } catch (err) {
      setLocalNote(err instanceof Error ? err.message : String(err));
    } finally {
      busy.current = false;
    }
  };

  const isDark = chatMode === 'dark';
  const sizeLabel = formatFileSize(item.size);
  const dateLabel = formatSearchItemDate(item.createdAt, Date.now(), language);
  const metaLine = [sizeLabel, item.senderName, dateLabel].filter(Boolean).join(' · ');
  const isDownloading = job?.kind === 'downloading';
  const statusHint = isDownloading
    ? (job.progress || t('chat.fileStatus.downloading'))
    : job?.kind === 'error'
      ? job.message
      : localNote;

  return (
    <View style={[styles.fileRow, { borderTopColor: colors.border }]} testID="chat-search-file-card">
      <Pressable
        onPress={() => { void openOrDownload(); }}
        accessibilityRole="button"
        accessibilityLabel={`${t('chat.search.openFile')}: ${item.name}`}
        style={({ pressed }) => [styles.fileMainBtn, pressed && { opacity: 0.72 }]}
      >
        <View style={[styles.fileBadge, { backgroundColor: isDark ? item.badge.darkBg : item.badge.bg }]}>
          <Text
            style={[styles.fileBadgeText, item.badge.glyph.length >= 3 && styles.fileBadgeTextSmall]}
            numberOfLines={1}
          >
            {item.badge.glyph}
          </Text>
        </View>
        <View style={styles.fileInfo}>
          <Text
            ref={fullTextTitleRef(item.name) as any}
            style={[styles.fileName, { color: colors.text }]}
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {item.name}
          </Text>
          <Text style={[styles.fileMeta, { color: colors.textMuted }]} numberOfLines={1}>
            {metaLine}
          </Text>
          {statusHint ? (
            <Text
              style={[
                styles.fileStatusHint,
                { color: job?.kind === 'error' || localNote ? colors.failed : colors.accent },
              ]}
              numberOfLines={1}
            >
              {statusHint}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <View style={styles.fileActions}>
        <Pressable
          onPress={() => { void openOrDownload(); }}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t('chat.search.openFile')}
          testID="chat-search-file-open"
          style={({ pressed }) => [styles.iconActionBtn, pressed && { opacity: 0.65 }]}
        >
          {isDownloading ? (
            <ActivityIndicator size="small" color={colors.accent} style={{ transform: [{ scale: 0.72 }] }} />
          ) : (
            <Ionicons
              name={activeLocal ? 'open-outline' : 'download-outline'}
              size={16}
              color={colors.textSecondary}
            />
          )}
        </Pressable>
        <Pressable
          onPress={onLocate}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={t('chat.locateChat')}
          testID="chat-search-file-locate"
          style={({ pressed }) => [styles.locateChip, { backgroundColor: colors.subtleFill }, pressed && { opacity: 0.7 }]}
        >
          <Text style={[styles.locateChipText, { color: colors.accent }]} numberOfLines={1}>
            {t('chat.locate')}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function ChatSearchPanel({
  cfg,
  alias,
  desktop,
  pointer,
  activeTab,
  onChangeTab,
  query,
  onChangeQuery,
  inputRef,
  onClose,
  searchState,
  searchHits,
  searchCurrent,
  onStepSearch,
  onLocateHit,
  onRetrySearchOlder,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  reachedSearchLimit,
  loadedCount,
  mediaIndex,
  resolveLocalFile,
  onLocateMessage,
  onOpenImageViewer,
  renderSearchHitMeta,
}: ChatSearchPanelProps) {
  const { colors } = useChatTheme();
  const styles = useStyles(appStyles);
  const { t, language } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const [fileType, setFileType] = useState<FileTypeFilter>('all');
  const [senderFilter, setSenderFilter] = useState<SenderFilter>('all');
  const [timeRange, setTimeRange] = useState<TimeRangeFilter>('all');
  const [openMenu, setOpenMenu] = useState<OpenFilterMenu>(null);

  // Close open filter dropdown when switching tabs
  useEffect(() => {
    setOpenMenu(null);
  }, [activeTab]);

  const filteredFiles = useMemo(
    () => filterChatSearchFiles(mediaIndex.files, { query, fileType, sender: senderFilter, timeRange }),
    [mediaIndex.files, query, fileType, senderFilter, timeRange],
  );
  const filteredMedia = useMemo(
    () => filterChatSearchMedia(mediaIndex.media, { query, sender: senderFilter, timeRange }),
    [mediaIndex.media, query, senderFilter, timeRange],
  );
  const filteredLinks = useMemo(
    () => filterChatSearchLinks(mediaIndex.links, { query, sender: senderFilter, timeRange }),
    [mediaIndex.links, query, senderFilter, timeRange],
  );

  const mediaGallery = useMemo<ViewerImage[]>(() => {
    const env = { os: Platform.OS, tauri: !!(globalThis as any).__TAURI_INTERNALS__ };
    return filteredMedia
      .filter(m => m.kind === 'image')
      .map(m => viewerImageFor({
        key: m.fileId,
        name: m.name,
        isImage: true,
        uri: m.uri,
        needsAuth: m.needsAuth,
        mime: m.mime,
      }, env))
      .filter((v): v is ViewerImage => !!v);
  }, [filteredMedia]);

  const hasActiveFilter = (activeTab === 'files' && fileType !== 'all') || senderFilter !== 'all' || timeRange !== 'all';
  const resetFilters = () => {
    setFileType('all');
    setSenderFilter('all');
    setTimeRange('all');
    setOpenMenu(null);
  };

  const placeholder = activeTab === 'files'
    ? t('chat.search.placeholder.files')
    : activeTab === 'media'
      ? t('chat.search.placeholder.media')
      : activeTab === 'links'
        ? t('chat.search.placeholder.links')
        : t('chat.search');

  const senderOptions = useMemo<Array<{ value: SenderFilter; label: string }>>(() => {
    const base: Array<{ value: SenderFilter; label: string }> = [
      { value: 'all', label: t('chat.search.sender.all') },
      { value: 'me', label: t('chat.search.sender.me') },
      { value: 'other', label: t('chat.search.sender.other') },
    ];
    if (mediaIndex.senders.length > 2) {
      for (const name of mediaIndex.senders) {
        base.push({ value: `sender:${name}`, label: name });
      }
    }
    return base;
  }, [mediaIndex.senders, t]);

  const senderFilterLabel = senderFilter === 'all'
    ? t('chat.search.filter.sender')
    : senderFilter === 'me'
      ? t('chat.search.sender.me')
      : senderFilter === 'other'
        ? t('chat.search.sender.other')
        : senderFilter.slice('sender:'.length);

  const typeFilterLabel = fileType === 'all'
    ? t('chat.search.filter.type')
    : t(`chat.search.fileType.${fileType}`);

  const timeFilterLabel = timeRange === 'all'
    ? t('chat.search.filter.time')
    : t(`chat.search.time.${timeRange}`);

  const openExternalLink = (url: string) => {
    void openExternal(url).catch(() => {});
  };

  const loadOlderFooter = hasOlder ? (
    <Pressable
      onPress={onLoadOlder}
      disabled={loadingOlder}
      accessibilityRole="button"
      testID="chat-search-load-older"
      style={({ pressed }) => [styles.loadOlderBtn, { borderTopColor: colors.border }, pressed && { opacity: 0.7 }]}
    >
      {loadingOlder ? (
        <ActivityIndicator size="small" color={colors.textMuted} />
      ) : null}
      <Text style={[styles.loadOlderText, { color: colors.accent }]}>
        {loadingOlder ? t('chat.search.loadingOlder') : t('chat.search.loadOlder')}
      </Text>
    </Pressable>
  ) : null;

  const gridCols = desktop ? 4 : 3;

  return (
    <View
      style={[
        styles.panel,
        activeTab === 'messages' ? styles.panelMessages : (desktop ? styles.panelMediaDesktop : styles.panelMediaMobile),
        { backgroundColor: colors.card, borderBottomColor: colors.border },
      ]}
      testID="chat-search-panel"
    >
      {/* Top search input row */}
      <View style={styles.searchBar}>
        <View style={[styles.searchInputWrap, { backgroundColor: colors.bg }]}>
          <Ionicons name="search-outline" size={15} color={colors.textMuted} />
          <TextInput
            ref={inputRef}
            value={query}
            onChangeText={onChangeQuery}
            placeholder={placeholder}
            placeholderTextColor={colors.textMuted}
            style={[styles.searchInput, { color: colors.text }]}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => { if (activeTab === 'messages') onStepSearch('older'); }}
            onKeyPress={(e: any) => {
              const k = e?.nativeEvent?.key;
              if (k === 'Escape') onClose();
              else if (activeTab === 'messages' && k === 'Enter' && e?.nativeEvent?.shiftKey) {
                e.preventDefault?.();
                onStepSearch('newer');
              }
            }}
            accessibilityLabel={t('chat.searchInput')}
          />
          {query.length > 0 ? (
            <Pressable
              onPress={() => onChangeQuery('')}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={t('chat.search.clear')}
              testID="chat-search-clear"
            >
              <Ionicons name="close-circle" size={16} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>

        {activeTab === 'messages' ? (
          <>
            <Text style={[styles.searchCount, { color: colors.textMuted }]}>
              {searchHits.length ? matchCountLabel(searchCurrent, searchHits.length) : t('chat.noMatchesCount')}
            </Text>
            <Pressable onPress={() => onStepSearch('newer')} hitSlop={8} accessibilityLabel={t('chat.newer')} disabled={searchHits.length === 0} style={({ pressed }) => [styles.searchNav, pressed && { opacity: 0.6 }]}>
              <Ionicons name="chevron-down-outline" size={18} color={searchHits.length ? colors.text : colors.textMuted} />
            </Pressable>
            <Pressable onPress={() => onStepSearch('older')} hitSlop={8} accessibilityLabel={t('chat.older')} disabled={searchHits.length === 0} style={({ pressed }) => [styles.searchNav, pressed && { opacity: 0.6 }]}>
              <Ionicons name="chevron-up-outline" size={18} color={searchHits.length ? colors.text : colors.textMuted} />
            </Pressable>
          </>
        ) : null}

        <Pressable onPress={onClose} hitSlop={8} accessibilityLabel={t('chat.closeSearch')} style={({ pressed }) => [styles.searchNav, pressed && { opacity: 0.6 }]}>
          <Text style={[styles.searchClose, { color: colors.accent }]}>{t('chat.cancel')}</Text>
        </Pressable>
      </View>

      {/* 4-Tab Bar: 消息 | 文件 | 图片/视频 | 链接 */}
      <View style={[styles.tabsBar, { borderBottomColor: colors.border }]} testID="chat-search-tabs">
        {TABS.map(tab => {
          const selected = activeTab === tab;
          const count = tab === 'files'
            ? mediaIndex.files.length
            : tab === 'media'
              ? mediaIndex.media.length
              : tab === 'links'
                ? mediaIndex.links.length
                : null;
          return (
            <Pressable
              key={tab}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              testID={`chat-search-tab-${tab}`}
              onPress={() => onChangeTab(tab)}
              style={({ pressed }) => [styles.tabItem, pressed && { opacity: 0.72 }]}
            >
              <View style={styles.tabLabelRow}>
                <Text
                  style={[
                    styles.tabText,
                    { color: selected ? colors.accent : colors.textSecondary },
                    selected && styles.tabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  {t(`chat.search.tab.${tab}`)}
                </Text>
                {count !== null && count > 0 ? (
                  <Text style={[styles.tabCount, { color: selected ? colors.accent : colors.textMuted }]} numberOfLines={1}>
                    {count}
                  </Text>
                ) : null}
              </View>
              <View style={[styles.tabIndicator, selected && { backgroundColor: colors.accent }]} />
            </Pressable>
          );
        })}
      </View>

      {/* Lightweight filter strip (Files / Media / Links) */}
      {activeTab !== 'messages' ? (
        <View style={[styles.filterBarWrap, { borderBottomColor: colors.border }]} testID="chat-search-filter-bar">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterPillsRow}>
            {activeTab === 'files' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: openMenu === 'type' }}
                testID="chat-search-filter-type"
                onPress={() => setOpenMenu(m => (m === 'type' ? null : 'type'))}
                style={[
                  styles.filterPill,
                  {
                    backgroundColor: fileType !== 'all' || openMenu === 'type' ? `${colors.accent}18` : colors.subtleFill,
                    borderColor: fileType !== 'all' || openMenu === 'type' ? `${colors.accent}55` : 'transparent',
                  },
                ]}
              >
                <Text style={[styles.filterPillText, { color: fileType !== 'all' ? colors.accent : colors.textSecondary }]} numberOfLines={1}>
                  {typeFilterLabel}
                </Text>
                <Ionicons name={openMenu === 'type' ? 'chevron-up' : 'chevron-down'} size={12} color={fileType !== 'all' ? colors.accent : colors.textMuted} />
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: openMenu === 'sender' }}
              testID="chat-search-filter-sender"
              onPress={() => setOpenMenu(m => (m === 'sender' ? null : 'sender'))}
              style={[
                styles.filterPill,
                {
                  backgroundColor: senderFilter !== 'all' || openMenu === 'sender' ? `${colors.accent}18` : colors.subtleFill,
                  borderColor: senderFilter !== 'all' || openMenu === 'sender' ? `${colors.accent}55` : 'transparent',
                },
              ]}
            >
              <Text style={[styles.filterPillText, { color: senderFilter !== 'all' ? colors.accent : colors.textSecondary }]} numberOfLines={1}>
                {senderFilterLabel}
              </Text>
              <Ionicons name={openMenu === 'sender' ? 'chevron-up' : 'chevron-down'} size={12} color={senderFilter !== 'all' ? colors.accent : colors.textMuted} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: openMenu === 'time' }}
              testID="chat-search-filter-time"
              onPress={() => setOpenMenu(m => (m === 'time' ? null : 'time'))}
              style={[
                styles.filterPill,
                {
                  backgroundColor: timeRange !== 'all' || openMenu === 'time' ? `${colors.accent}18` : colors.subtleFill,
                  borderColor: timeRange !== 'all' || openMenu === 'time' ? `${colors.accent}55` : 'transparent',
                },
              ]}
            >
              <Text style={[styles.filterPillText, { color: timeRange !== 'all' ? colors.accent : colors.textSecondary }]} numberOfLines={1}>
                {timeFilterLabel}
              </Text>
              <Ionicons name={openMenu === 'time' ? 'chevron-up' : 'chevron-down'} size={12} color={timeRange !== 'all' ? colors.accent : colors.textMuted} />
            </Pressable>

            {hasActiveFilter ? (
              <Pressable
                accessibilityRole="button"
                testID="chat-search-filter-reset"
                onPress={resetFilters}
                style={styles.resetBtn}
              >
                <Text style={[styles.resetText, { color: colors.accent }]}>{t('chat.search.filter.reset')}</Text>
              </Pressable>
            ) : null}
          </ScrollView>

          {/* Inline filter option selector */}
          {openMenu === 'type' ? (
            <View style={styles.filterChoicesWrap} testID="chat-search-filter-menu-type">
              {FILE_TYPES.map(ft => {
                const active = fileType === ft;
                return (
                  <Pressable
                    key={ft}
                    accessibilityRole="button"
                    onPress={() => { setFileType(ft); setOpenMenu(null); }}
                    style={[
                      styles.choiceChip,
                      { backgroundColor: active ? colors.accent : colors.bg, borderColor: active ? colors.accent : colors.border },
                    ]}
                  >
                    <Text style={[styles.choiceText, { color: active ? colors.onAccent : colors.textSecondary }]}>
                      {t(`chat.search.fileType.${ft}`)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {openMenu === 'sender' ? (
            <View style={styles.filterChoicesWrap} testID="chat-search-filter-menu-sender">
              {senderOptions.map(opt => {
                const active = senderFilter === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="button"
                    onPress={() => { setSenderFilter(opt.value); setOpenMenu(null); }}
                    style={[
                      styles.choiceChip,
                      { backgroundColor: active ? colors.accent : colors.bg, borderColor: active ? colors.accent : colors.border },
                    ]}
                  >
                    <Text style={[styles.choiceText, { color: active ? colors.onAccent : colors.textSecondary }]} numberOfLines={1}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {openMenu === 'time' ? (
            <View style={styles.filterChoicesWrap} testID="chat-search-filter-menu-time">
              {TIME_RANGES.map(tr => {
                const active = timeRange === tr;
                return (
                  <Pressable
                    key={tr}
                    accessibilityRole="button"
                    onPress={() => { setTimeRange(tr); setOpenMenu(null); }}
                    style={[
                      styles.choiceChip,
                      { backgroundColor: active ? colors.accent : colors.bg, borderColor: active ? colors.accent : colors.border },
                    ]}
                  >
                    <Text style={[styles.choiceText, { color: active ? colors.onAccent : colors.textSecondary }]}>
                      {t(`chat.search.time.${tr}`)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* ── Tab 1: Messages (existing full-text message search) ── */}
      {activeTab === 'messages' ? (
        searchState === 'idle' ? (
          <Text style={[styles.searchHint, { color: colors.textMuted }]}>{t('chat.searchHint', { alias })}</Text>
        ) : searchState === 'failed' ? (
          <View style={styles.searchStateRow}>
            <Text style={[styles.searchHint, { color: colors.textMuted }]}>{t('chat.historyFailed')}</Text>
            <Pressable onPress={onRetrySearchOlder} hitSlop={8}>
              <Text style={[styles.searchAction, { color: colors.accent }]}>{t('chat.retry')}</Text>
            </Pressable>
          </View>
        ) : searchState === 'loading' ? (
          <View style={styles.searchStateRow}>
            <ActivityIndicator color={colors.textMuted} />
            <Text style={[styles.searchHint, { color: colors.textMuted }]}>{t('chat.searchOlder')}</Text>
          </View>
        ) : searchState === 'empty' ? (
          <Text style={[styles.searchHint, { color: colors.textMuted }]}>
            {reachedSearchLimit
              ? t('chat.searchLimit', { count: loadedCount, gesture: pointer ? t('chat.scrollUp') : t('chat.swipeUp') })
              : t('chat.notFound')}
          </Text>
        ) : (
          <FlatList
            data={searchHits}
            keyExtractor={h => h.key}
            style={styles.resultsList}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item: h, index: i }) => (
              <Pressable
                onPress={() => onLocateHit(i)}
                style={({ pressed }) => [
                  styles.resultRow,
                  { borderTopColor: colors.border },
                  i === searchCurrent && { backgroundColor: `${colors.accent}14` },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <View style={{ flex: 1 }}>
                  {renderSearchHitMeta ? renderSearchHitMeta(h) : (
                    <ChatMetaLine
                      name={h.sender ?? '—'}
                      time={h.createdAt ? formatChatHeader(h.createdAt) : ''}
                      textStyle={[styles.resultMeta, { color: colors.textMuted }]}
                      style={styles.resultMetaRow}
                    />
                  )}
                  <Text style={[styles.resultSnippet, { color: colors.text }]} numberOfLines={2}>{h.snippet}</Text>
                </View>
                <Pressable onPress={() => onLocateHit(i)} hitSlop={8} accessibilityLabel={t('chat.locateChat')}>
                  <Text style={[styles.searchAction, { color: colors.accent }]}>{t('chat.locate')}</Text>
                </Pressable>
              </Pressable>
            )}
          />
        )
      ) : null}

      {/* ── Tab 2: Files (Feishu-style file cards, zero-input lists all files) ── */}
      {activeTab === 'files' ? (
        filteredFiles.length === 0 ? (
          <View style={styles.emptyWrap} testID="chat-search-files-empty">
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              {query.trim() || hasActiveFilter ? t('chat.search.empty.filesFiltered') : t('chat.search.empty.files')}
            </Text>
            {loadOlderFooter}
          </View>
        ) : (
          <FlatList
            data={filteredFiles}
            keyExtractor={item => item.id}
            style={styles.mediaResultsList}
            keyboardShouldPersistTaps="handled"
            ListFooterComponent={loadOlderFooter}
            renderItem={({ item }) => (
              <SearchFileCardRow
                item={item}
                cfg={cfg}
                localFile={resolveLocalFile(item)}
                language={language}
                onLocate={() => onLocateMessage(item.messageKey)}
              />
            )}
          />
        )
      ) : null}

      {/* ── Tab 3: Photos / Videos thumbnail grid ── */}
      {activeTab === 'media' ? (
        filteredMedia.length === 0 ? (
          <View style={styles.emptyWrap} testID="chat-search-media-empty">
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              {query.trim() || hasActiveFilter ? t('chat.search.empty.mediaFiltered') : t('chat.search.empty.media')}
            </Text>
            {loadOlderFooter}
          </View>
        ) : (
          <ScrollView style={styles.mediaResultsList} keyboardShouldPersistTaps="handled">
            <View style={styles.mediaGrid} testID="chat-search-media-grid">
              {filteredMedia.map(item => {
                const localFile = resolveLocalFile(item);
                const hasHubCopy = Boolean(item.uri && !isSyntheticLocalFileId(item.fileId));
                const cellWidth = `${100 / gridCols}%` as any;
                return (
                  <View key={item.id} style={[styles.mediaCellWrap, { width: cellWidth }]} testID="chat-search-media-cell">
                    <View style={[styles.mediaTile, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}>
                      {item.kind === 'video' ? (
                        <Pressable
                          onPress={() => onLocateMessage(item.messageKey)}
                          accessibilityRole="button"
                          accessibilityLabel={item.name}
                          style={styles.videoTileInner}
                        >
                          <Ionicons name="play-circle" size={28} color={colors.textSecondary} />
                          <Text style={[styles.videoTileLabel, { color: colors.textSecondary }]} numberOfLines={1}>
                            {item.name}
                          </Text>
                          <View style={styles.videoTag}>
                            <Text style={styles.videoTagText}>{t('chat.search.videoTag')}</Text>
                          </View>
                        </Pressable>
                      ) : !item.needsAuth && item.uri ? (
                        <Pressable
                          onPress={() => onOpenImageViewer(mediaGallery, item.fileId, item.uri)}
                          accessibilityLabel={t('chat.previewName', { name: item.name })}
                          style={styles.mediaThumbFill}
                        >
                          <Image source={{ uri: item.uri }} style={styles.mediaThumbImg} resizeMode="cover" />
                        </Pressable>
                      ) : Platform.OS === 'web' ? (
                        <AuthedWebThumb
                          uri={item.uri ?? ''}
                          name={item.name}
                          mime={item.mime}
                          token={cfg.token}
                          localFile={localFile}
                          localOnly={item.localOnly}
                          hasHubCopy={hasHubCopy}
                          fill
                          onPress={objectUrl => onOpenImageViewer(mediaGallery, item.fileId, objectUrl)}
                        />
                      ) : (
                        <AuthedThumb
                          fileId={item.fileId}
                          name={item.name}
                          mime={item.mime}
                          serverUrl={cfg.serverUrl}
                          token={cfg.token}
                          fill
                          onPress={localUri => onOpenImageViewer(mediaGallery, item.fileId, localUri)}
                        />
                      )}
                      <Pressable
                        onPress={() => onLocateMessage(item.messageKey)}
                        hitSlop={4}
                        accessibilityRole="button"
                        accessibilityLabel={t('chat.locateChat')}
                        testID="chat-search-media-locate"
                        style={styles.mediaLocateBtn}
                      >
                        <Ionicons name="locate-outline" size={12} color="#FFFFFF" />
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
            {loadOlderFooter}
          </ScrollView>
        )
      ) : null}

      {/* ── Tab 4: External Links ── */}
      {activeTab === 'links' ? (
        filteredLinks.length === 0 ? (
          <View style={styles.emptyWrap} testID="chat-search-links-empty">
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              {query.trim() || hasActiveFilter ? t('chat.search.empty.linksFiltered') : t('chat.search.empty.links')}
            </Text>
            {loadOlderFooter}
          </View>
        ) : (
          <FlatList
            data={filteredLinks}
            keyExtractor={item => item.id}
            style={styles.mediaResultsList}
            keyboardShouldPersistTaps="handled"
            ListFooterComponent={loadOlderFooter}
            renderItem={({ item }) => {
              const dateLabel = formatSearchItemDate(item.createdAt, Date.now(), language);
              const metaLine = [item.senderName, dateLabel].filter(Boolean).join(' · ');
              return (
                <View style={[styles.fileRow, { borderTopColor: colors.border }]} testID="chat-search-link-card">
                  <Pressable
                    onPress={() => openExternalLink(item.url)}
                    accessibilityRole="link"
                    accessibilityLabel={`${t('chat.search.openLink')}: ${item.title}`}
                    style={({ pressed }) => [styles.fileMainBtn, pressed && { opacity: 0.72 }]}
                  >
                    <View style={[styles.linkIconBox, { backgroundColor: colors.subtleFill }]}>
                      <Ionicons name="link-outline" size={18} color={colors.accent} />
                    </View>
                    <View style={styles.fileInfo}>
                      <Text style={[styles.fileName, { color: colors.text }]} numberOfLines={1}>
                        {item.title}
                      </Text>
                      <Text style={[styles.linkUrlText, { color: colors.textSecondary }]} numberOfLines={1}>
                        {item.url}
                      </Text>
                      <Text style={[styles.fileMeta, { color: colors.textMuted }]} numberOfLines={1}>
                        {metaLine}
                      </Text>
                    </View>
                  </Pressable>
                  <Pressable
                    onPress={() => onLocateMessage(item.messageKey)}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={t('chat.locateChat')}
                    testID="chat-search-link-locate"
                    style={({ pressed }) => [styles.locateChip, { backgroundColor: colors.subtleFill }, pressed && { opacity: 0.7 }]}
                  >
                    <Text style={[styles.locateChipText, { color: colors.accent }]} numberOfLines={1}>
                      {t('chat.locate')}
                    </Text>
                  </Pressable>
                </View>
              );
            }}
          />
        )
      ) : null}
    </View>
  );
}

const makeStyles = (colors = appColors) => StyleSheet.create({
  panel: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  panelMessages: {
    maxHeight: 350,
  },
  panelMediaDesktop: {
    maxHeight: 460,
  },
  panelMediaMobile: {
    maxHeight: 420,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs + 2,
  },
  searchInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control,
    minHeight: 34,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 5,
    minWidth: 0,
  },
  searchCount: {
    fontSize: 12,
    minWidth: 32,
    textAlign: 'center',
  },
  searchNav: {
    paddingHorizontal: 3,
    paddingVertical: 4,
  },
  searchClose: {
    fontSize: 14,
  },
  tabsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    gap: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabItem: {
    paddingTop: 6,
    alignItems: 'center',
  },
  tabLabelRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    paddingBottom: 6,
  },
  tabText: {
    fontSize: 13,
    fontWeight: '500',
  },
  tabTextActive: {
    fontWeight: weight.strong,
  },
  tabCount: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  tabIndicator: {
    height: 2,
    width: '100%',
    borderRadius: radius.inline,
    backgroundColor: 'transparent',
  },
  filterBarWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
    gap: 6,
  },
  filterPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    paddingHorizontal: spacing.md,
  },
  filterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterPillText: {
    fontSize: 12,
    maxWidth: 110,
  },
  resetBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  resetText: {
    fontSize: 12,
  },
  filterChoicesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingBottom: 2,
  },
  choiceChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  choiceText: {
    fontSize: 12,
  },
  searchHint: {
    fontSize: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    flexShrink: 1,
  },
  searchStateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  searchAction: {
    fontSize: 13,
    paddingHorizontal: spacing.sm,
  },
  resultsList: {
    maxHeight: 240,
  },
  mediaResultsList: {
    maxHeight: 330,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  resultMeta: {
    fontSize: 11,
  },
  resultMetaRow: {
    marginBottom: 2,
  },
  resultSnippet: {
    fontSize: 13,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  fileMainBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
  },
  fileBadge: {
    width: 38,
    height: 38,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  fileBadgeText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: weight.strong,
  },
  fileBadgeTextSmall: {
    fontSize: 11,
    letterSpacing: -0.3,
  },
  fileInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  fileName: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  fileMeta: {
    fontSize: 11.5,
  },
  fileStatusHint: {
    fontSize: 11,
  },
  fileActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  iconActionBtn: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locateChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  locateChipText: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  emptyWrap: {
    alignItems: 'center',
    paddingVertical: spacing.lg,
    gap: spacing.sm,
  },
  emptyText: {
    fontSize: 13,
  },
  loadOlderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  loadOlderText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  mediaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: spacing.xs + 2,
  },
  mediaCellWrap: {
    padding: 3,
    aspectRatio: 1,
  },
  mediaTile: {
    flex: 1,
    width: '100%',
    height: '100%',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    position: 'relative',
  },
  mediaThumbFill: {
    width: '100%',
    height: '100%',
  },
  mediaThumbImg: {
    width: '100%',
    height: '100%',
  },
  videoTileInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
    gap: 4,
  },
  videoTileLabel: {
    fontSize: 10.5,
    textAlign: 'center',
  },
  videoTag: {
    position: 'absolute',
    top: 4,
    left: 4,
    backgroundColor: 'rgba(0,0,0,0.56)',
    borderRadius: radius.mark,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  videoTagText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: weight.strong,
  },
  mediaLocateBtn: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.52)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkIconBox: {
    width: 36,
    height: 36,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  linkUrlText: {
    fontSize: 11.5,
  },
});

const useStyles = chatStyles(({ colors }) => makeStyles(colors));
let appStyles = makeStyles();
onThemeChange(() => { appStyles = makeStyles(); });
