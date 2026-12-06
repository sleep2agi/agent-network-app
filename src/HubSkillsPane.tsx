// Hub 服务器管理 → 技能广场（#1473 / #909 / #5992）。
//
// 完整闭环：
// 1. 全文预览（GET /api/skills/:skill_id + 复制正文）；
// 2. 管理员在线审核（「待审核 (N)」页签、通过并发布 / 拒绝 + 备注）；
// 3. 新建发布（POST /api/skills，管理员直接上线、成员进入待审）；
// 4. 一键安装到节点（选择本网在线节点多选/单选 + 逐节点进度反馈）；
// 5. 全网节点自动同步开关（PATCH /api/skills/:skill_id）。
// 老 Hub 仅支持只读列表或返回 404/HTML 时，静默降级为只读展示并隐藏不可用写操作。
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import DialogFrame from './DialogFrame';
import {
  createHubSkill,
  fetchHubNodes,
  fetchHubSkillDetail,
  fetchHubSkills,
  fetchStatus,
  installNodeSkill,
  reviewHubSkill,
  updateHubSkill,
  waitForNodeSkillRequest,
  type HubConfig,
  type HubSkillDetail,
  type HubSkillRow,
  type HubSkillsResult,
  type NodeSkillRequestStatus,
} from './api';
import MarkdownMessage from './MarkdownMessage';
import { stripFrontmatter } from './node-skills';
import {
  filterHubSkills,
  hubSkillBadge,
  hubSkillSubtitle,
  hubSkillsSupportsWrite,
  hubSkillsTabEmptyText,
  hubSkillsView,
  isAutoSyncEnabled,
  nodeSkillOpMessage,
  pendingSkillsCount,
  selectInstallableOnlineNodes,
  showPendingToggle,
  suggestSlugFromName,
  validateNewHubSkillForm,
  type HubSkillsTab,
  type InstallableNodeOption,
} from './hub-skills';
import { colors, onThemeChange, radius, spacing, type, weight } from './theme';

const MONO = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

type NodeInstallProgress = {
  status: NodeSkillRequestStatus | 'submitting';
  error?: string | null;
};

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.sm,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    flexWrap: 'wrap',
  },
  title: { color: colors.text, fontSize: type.title, fontWeight: weight.strong },
  hint: { color: colors.textSecondary, fontSize: type.small },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
    marginTop: spacing.xs,
  },
  tabGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  tabChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  tabChipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
  },
  tabChipText: { color: colors.textSecondary, fontSize: type.small },
  tabChipTextActive: { color: colors.accent, fontWeight: weight.strong },
  searchInput: {
    flexGrow: 1,
    minWidth: 160,
    maxWidth: 280,
    height: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    color: colors.text,
    fontSize: type.small,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    height: 32,
    borderRadius: radius.item,
    backgroundColor: colors.accent,
    justifyContent: 'center',
  },
  primaryBtnText: { color: colors.onAccent, fontSize: type.small, fontWeight: weight.strong },
  ghostBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    height: 30,
    borderRadius: radius.item,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  ghostBtnText: { color: colors.text, fontSize: type.small },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    height: 30,
    borderRadius: radius.item,
    borderWidth: 1,
    borderColor: colors.failed,
    backgroundColor: 'transparent',
    justifyContent: 'center',
  },
  dangerBtnText: { color: colors.failed, fontSize: type.small },
  scroll: { flex: 1 },
  scrollInner: { padding: spacing.xl, gap: spacing.md },
  notice: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: colors.tonalBg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  noticeText: { color: colors.text, fontSize: type.small, flex: 1 },
  row: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.control,
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.card,
  },
  rowTitle: { color: colors.text, fontSize: type.body, fontWeight: weight.strong, flexShrink: 1 },
  slugTag: { color: colors.textMuted, fontSize: type.caption, fontFamily: MONO },
  sub: { color: colors.textSecondary, fontSize: type.small },
  desc: { color: colors.textSecondary, fontSize: type.small, lineHeight: 19 },
  badge: { fontSize: type.caption, paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.mark, overflow: 'hidden' },
  badgeOk: { color: colors.text, backgroundColor: colors.tonalBg },
  badgeWarn: { color: colors.text, backgroundColor: colors.border },
  badgeMuted: { color: colors.textSecondary, backgroundColor: colors.groupedRow },
  syncPill: {
    fontSize: type.caption,
    color: colors.accent,
    backgroundColor: colors.tonalBg,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.mark,
    overflow: 'hidden',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    flexWrap: 'wrap',
    paddingTop: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  switchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingHorizontal: spacing.md,
    borderRadius: radius.item,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  switchPillOn: {
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
  },
  switchDot: {
    width: 10,
    height: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.textMuted,
  },
  switchDotOn: {
    backgroundColor: colors.accent,
  },
  previewBox: {
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    gap: spacing.sm,
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  reviewNoteInput: {
    flexGrow: 1,
    minWidth: 160,
    height: 30,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.item,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    color: colors.text,
    fontSize: type.small,
  },
  toggle: { alignSelf: 'flex-start', paddingVertical: spacing.xs },
  toggleText: { color: colors.accent, fontSize: type.small },
  error: { color: colors.text, fontSize: type.body },
  retry: { alignSelf: 'flex-start', paddingVertical: spacing.xs },
  dialogFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  fieldLabel: { color: colors.textSecondary, fontSize: type.small, marginBottom: 4 },
  textInput: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.item,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    color: colors.text,
    fontSize: type.small,
  },
  textArea: {
    minHeight: 160,
    padding: spacing.md,
    borderRadius: radius.item,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.inputBg,
    color: colors.text,
    fontSize: type.small,
    fontFamily: MONO,
    textAlignVertical: 'top',
  },
  nodeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.item,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  nodeRowSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
  },
});

export default function HubSkillsPane({ cfg }: { cfg: HubConfig }) {
  const [result, setResult] = useState<HubSkillsResult | null>(null);
  const [includePendingLegacy, setIncludePendingLegacy] = useState(false);
  const [tab, setTab] = useState<HubSkillsTab>('published');
  const [query, setQuery] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [writeDisabled, setWriteDisabled] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailCache, setDetailCache] = useState<Record<string, HubSkillDetail>>({});
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [busySkillId, setBusySkillId] = useState<string | null>(null);

  // 新建技能弹窗
  const [createOpen, setCreateOpen] = useState(false);
  const [formName, setFormName] = useState('');
  const [formSlug, setFormSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [formVersion, setFormVersion] = useState('1.0.0');
  const [formDesc, setFormDesc] = useState('');
  const [formContent, setFormContent] = useState('');
  const [formAutoSync, setFormAutoSync] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // 安装到节点弹窗
  const [installSkill, setInstallSkill] = useState<HubSkillRow | null>(null);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [nodeOptions, setNodeOptions] = useState<InstallableNodeOption[]>([]);
  const [nodesError, setNodesError] = useState<string | null>(null);
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const [installProgress, setInstallProgress] = useState<Record<string, NodeInstallProgress>>({});
  const [installing, setInstalling] = useState(false);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [, forceTheme] = useState(0);
  useEffect(() => onThemeChange(() => forceTheme(n => n + 1)), []);
  const styles = makeStyles();

  // 切换服务器/账号/网络时重置能力探测与弹窗状态
  useEffect(() => {
    setWriteDisabled(false);
    setExpandedId(null);
    setDetailCache({});
    setDetailError({});
    setNotice(null);
    setTab('published');
  }, [cfg.serverUrl, cfg.token, cfg.networkId]);

  const effectiveIncludePending = !writeDisabled || includePendingLegacy;

  useEffect(() => {
    let cancel = false;
    setResult(null);
    void fetchHubSkills(cfg, { includePending: effectiveIncludePending }).then(r => {
      if (cancel) return;
      setResult(r);
    });
    return () => { cancel = true; };
  }, [cfg.serverUrl, cfg.token, cfg.networkId, effectiveIncludePending, reloadKey]);

  const retry = useCallback(() => setReloadKey(k => k + 1), []);
  const writeSupported = !writeDisabled && hubSkillsSupportsWrite(result);
  const isReviewer = !!(result && result.ok && result.reviewer);
  const pendingCount = pendingSkillsCount(result);
  const baseView = hubSkillsView(result, effectiveIncludePending);

  const visibleRows = useMemo(() => {
    if (!result || !result.ok) return [];
    if (!writeSupported) return result.skills;
    const activeTab: HubSkillsTab = isReviewer ? tab : 'published';
    return filterHubSkills(result.skills, activeTab, query);
  }, [result, writeSupported, isReviewer, tab, query]);

  const togglePreview = async (row: HubSkillRow) => {
    if (!writeSupported) return;
    if (expandedId === row.skill_id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(row.skill_id);
    if (detailCache[row.skill_id]) return;
    setDetailLoadingId(row.skill_id);
    setDetailError(prev => {
      const next = { ...prev };
      delete next[row.skill_id];
      return next;
    });
    const res = await fetchHubSkillDetail(cfg, row.skill_id);
    if (!mounted.current) return;
    setDetailLoadingId(cur => (cur === row.skill_id ? null : cur));
    if (!res.ok) {
      if (res.unsupported) {
        // 老 Hub 无详情接口：静默降级为只读视图，不弹报错
        setWriteDisabled(true);
        setExpandedId(null);
        return;
      }
      setDetailError(prev => ({ ...prev, [row.skill_id]: res.error }));
      return;
    }
    setDetailCache(prev => ({ ...prev, [row.skill_id]: res.skill }));
  };

  const handleCopyContent = async (skillId: string, content: string) => {
    try {
      await Clipboard.setStringAsync(content);
      setCopiedId(skillId);
      setTimeout(() => {
        if (mounted.current) setCopiedId(cur => (cur === skillId ? null : cur));
      }, 1600);
    } catch {
      /* 剪贴板不可用时静默 */
    }
  };

  const handleReview = async (row: HubSkillRow, decision: 'published' | 'rejected') => {
    if (busySkillId) return;
    setBusySkillId(row.skill_id);
    setNotice(null);
    const res = await reviewHubSkill(cfg, row.skill_id, {
      decision,
      review_note: reviewNotes[row.skill_id] ?? '',
    });
    if (!mounted.current) return;
    setBusySkillId(null);
    if (!res.ok) {
      if (res.unsupported) {
        setWriteDisabled(true);
        return;
      }
      setNotice(res.error);
      return;
    }
    setNotice(decision === 'published' ? `已通过并发布「${row.name || row.slug}」` : `已拒绝「${row.name || row.slug}」`);
    setReviewNotes(prev => {
      const next = { ...prev };
      delete next[row.skill_id];
      return next;
    });
    setReloadKey(k => k + 1);
  };

  const handleToggleAutoSync = async (row: HubSkillRow) => {
    if (busySkillId) return;
    const nextVal = !isAutoSyncEnabled(row);
    setBusySkillId(row.skill_id);
    setNotice(null);
    const res = await updateHubSkill(cfg, row.skill_id, { auto_sync_network: nextVal });
    if (!mounted.current) return;
    setBusySkillId(null);
    if (!res.ok) {
      if (res.unsupported) {
        setWriteDisabled(true);
        return;
      }
      setNotice(res.error);
      return;
    }
    setResult(prev => {
      if (!prev || !prev.ok) return prev;
      return {
        ...prev,
        skills: prev.skills.map(s => (s.skill_id === row.skill_id ? { ...s, auto_sync_network: nextVal } : s)),
      };
    });
    setNotice(nextVal ? `已开启「${row.name || row.slug}」全网节点自动同步` : `已关闭「${row.name || row.slug}」全网节点自动同步`);
  };

  const openCreateModal = () => {
    setFormName('');
    setFormSlug('');
    setSlugTouched(false);
    setFormVersion('1.0.0');
    setFormDesc('');
    setFormContent('');
    setFormAutoSync(false);
    setFormError(null);
    setCreateOpen(true);
  };

  const handleCreateSubmit = async () => {
    if (creating) return;
    const err = validateNewHubSkillForm({
      name: formName,
      slug: formSlug,
      version: formVersion,
      content: formContent,
    });
    if (err) {
      setFormError(err);
      return;
    }
    setCreating(true);
    setFormError(null);
    const res = await createHubSkill(cfg, {
      name: formName,
      slug: formSlug,
      version: formVersion,
      description: formDesc,
      content: formContent,
      ...(isReviewer ? { auto_sync_network: formAutoSync } : {}),
    });
    if (!mounted.current) return;
    setCreating(false);
    if (!res.ok) {
      if (res.unsupported) {
        setCreateOpen(false);
        setWriteDisabled(true);
        return;
      }
      setFormError(res.error);
      return;
    }
    setCreateOpen(false);
    setNotice(
      res.skill?.status === 'pending' || !isReviewer
        ? `已提交「${formName.trim()}」，等待管理员审核`
        : `已发布技能「${formName.trim()}」`,
    );
    setReloadKey(k => k + 1);
  };

  const openInstallModal = async (row: HubSkillRow) => {
    setInstallSkill(row);
    setNodeOptions([]);
    setSelectedNodes([]);
    setInstallProgress({});
    setNodesError(null);
    setNodesLoading(true);
    try {
      const [hubNodes, status] = await Promise.all([fetchHubNodes(cfg), fetchStatus(cfg)]);
      if (!mounted.current) return;
      const options = selectInstallableOnlineNodes(hubNodes.nodes ?? [], status.sessions ?? []);
      setNodeOptions(options);
      if (options.length === 1) setSelectedNodes([options[0]!.node_id]);
    } catch {
      if (mounted.current) setNodesError('暂时无法获取本网在线节点，请稍后重试');
    } finally {
      if (mounted.current) setNodesLoading(false);
    }
  };

  const toggleNodeSelection = (nodeId: string) => {
    if (installing) return;
    setSelectedNodes(prev => (prev.includes(nodeId) ? prev.filter(id => id !== nodeId) : [...prev, nodeId]));
  };

  const handleInstallConfirm = async () => {
    if (!installSkill || installing || selectedNodes.length === 0) return;
    setInstalling(true);
    const targetIds = [...selectedNodes];
    const initial: Record<string, NodeInstallProgress> = {};
    for (const id of targetIds) initial[id] = { status: 'submitting' };
    setInstallProgress(initial);

    let sawUnsupported = false;
    await Promise.all(
      targetIds.map(async nodeId => {
        const enq = await installNodeSkill(cfg, nodeId, installSkill.skill_id);
        if (!mounted.current) return;
        if (!enq.ok) {
          if (enq.unsupported) sawUnsupported = true;
          setInstallProgress(prev => ({ ...prev, [nodeId]: { status: 'failed', error: enq.error } }));
          return;
        }
        setInstallProgress(prev => ({ ...prev, [nodeId]: { status: 'pending' } }));
        const done = await waitForNodeSkillRequest(cfg, nodeId, enq.request_id, {
          isCancelled: () => !mounted.current,
        });
        if (!mounted.current) return;
        if (!done.ok) {
          if (done.unsupported) sawUnsupported = true;
          setInstallProgress(prev => ({ ...prev, [nodeId]: { status: 'failed', error: done.error } }));
          return;
        }
        setInstallProgress(prev => ({
          ...prev,
          [nodeId]: { status: done.status, error: done.error },
        }));
      }),
    );
    if (!mounted.current) return;
    setInstalling(false);
    if (sawUnsupported) {
      setInstallSkill(null);
      setWriteDisabled(true);
    }
  };

  return (
    <View testID="hub-skills-pane" style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <View style={{ gap: 2, flexShrink: 1 }}>
            <Text style={styles.title}>技能广场</Text>
            <Text style={styles.hint}>
              {writeSupported
                ? '当前网络共享的技能库，点击技能可查看正文、审核或一键安装到节点。'
                : 'Hub 上的技能目录。待审技能只有管理员能看到。'}
            </Text>
          </View>
          {writeSupported ? (
            <Pressable
              testID="hub-skills-create-btn"
              accessibilityRole="button"
              onPress={openCreateModal}
              style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.75 }]}
            >
              <Ionicons name="add" size={16} color={colors.onAccent} />
              <Text style={styles.primaryBtnText}>新建技能</Text>
            </Pressable>
          ) : null}
        </View>

        {!writeSupported && showPendingToggle(result) ? (
          <Pressable
            testID="hub-skills-pending-toggle"
            style={styles.toggle}
            onPress={() => setIncludePendingLegacy(v => !v)}
          >
            <Text style={styles.toggleText}>{includePendingLegacy ? '只看已发布' : '显示待审'}</Text>
          </Pressable>
        ) : null}

        {writeSupported && result?.ok ? (
          <View style={styles.toolbar}>
            {isReviewer ? (
              <View style={styles.tabGroup}>
                <Pressable
                  testID="hub-skills-tab-published"
                  accessibilityRole="button"
                  onPress={() => setTab('published')}
                  style={[styles.tabChip, tab === 'published' && styles.tabChipActive]}
                >
                  <Text style={[styles.tabChipText, tab === 'published' && styles.tabChipTextActive]}>已发布</Text>
                </Pressable>
                {pendingCount > 0 || tab === 'pending' ? (
                  <Pressable
                    testID="hub-skills-tab-pending"
                    accessibilityRole="button"
                    onPress={() => setTab('pending')}
                    style={[styles.tabChip, tab === 'pending' && styles.tabChipActive]}
                  >
                    <Text style={[styles.tabChipText, tab === 'pending' && styles.tabChipTextActive]}>
                      {`待审核 (${pendingCount})`}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  testID="hub-skills-tab-all"
                  accessibilityRole="button"
                  onPress={() => setTab('all')}
                  style={[styles.tabChip, tab === 'all' && styles.tabChipActive]}
                >
                  <Text style={[styles.tabChipText, tab === 'all' && styles.tabChipTextActive]}>全部</Text>
                </Pressable>
              </View>
            ) : null}
            <TextInput
              testID="hub-skills-search"
              value={query}
              onChangeText={setQuery}
              placeholder="搜索技能名称或简介…"
              placeholderTextColor={colors.textMuted}
              style={styles.searchInput}
            />
          </View>
        ) : null}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollInner}>
        {notice ? (
          <View testID="hub-skills-notice" style={styles.notice}>
            <Text style={styles.noticeText}>{notice}</Text>
            <Pressable accessibilityRole="button" onPress={() => setNotice(null)} hitSlop={8}>
              <Ionicons name="close" size={16} color={colors.textSecondary} />
            </Pressable>
          </View>
        ) : null}

        {baseView.kind === 'loading' ? <ActivityIndicator testID="hub-skills-loading" /> : null}

        {baseView.kind === 'error' ? (
          <View style={{ gap: spacing.sm }}>
            <Text testID="hub-skills-error" style={styles.error}>{baseView.text}</Text>
            {baseView.retryable ? (
              <Pressable testID="hub-skills-retry" style={styles.retry} onPress={retry}>
                <Text style={styles.toggleText}>重试</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {result?.ok && visibleRows.length === 0 ? (
          <Text testID="hub-skills-empty" style={styles.sub}>
            {writeSupported
              ? hubSkillsTabEmptyText(isReviewer ? tab : 'published', query, isReviewer)
              : baseView.kind === 'empty'
                ? baseView.text
                : hubSkillsTabEmptyText('published', query, isReviewer)}
          </Text>
        ) : null}

        {result?.ok && visibleRows.length > 0 ? visibleRows.map(row => {
          const badge = hubSkillBadge(row.status);
          const badgeStyle = badge.tone === 'ok' ? styles.badgeOk : badge.tone === 'warn' ? styles.badgeWarn : styles.badgeMuted;
          const expanded = writeSupported && expandedId === row.skill_id;
          const detail = detailCache[row.skill_id];
          const loadingDetail = detailLoadingId === row.skill_id;
          const errDetail = detailError[row.skill_id];
          const autoSync = isAutoSyncEnabled(row);
          const busy = busySkillId === row.skill_id;
          const canReviewRow = writeSupported && isReviewer && row.status === 'pending';
          const canInstallRow = writeSupported && row.status === 'published';
          const canAutoSyncRow = writeSupported && isReviewer && row.status === 'published';

          return (
            <View key={row.skill_id} testID={`hub-skill-${row.slug}`} style={styles.row}>
              <Pressable
                accessibilityRole={writeSupported ? 'button' : undefined}
                accessibilityState={writeSupported ? { expanded } : undefined}
                disabled={!writeSupported}
                onPress={() => void togglePreview(row)}
                style={{ gap: spacing.xs }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1, flexWrap: 'wrap' }}>
                    <Text style={styles.rowTitle}>{row.name || row.slug}</Text>
                    <Text style={styles.slugTag}>{row.slug}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                    {autoSync && row.status === 'published' ? (
                      <Text testID={`hub-skill-autosync-badge-${row.slug}`} style={styles.syncPill}>全网同步</Text>
                    ) : null}
                    <Text style={[styles.badge, badgeStyle]}>{badge.text}</Text>
                    {writeSupported ? (
                      <Text style={styles.sub}>{expanded ? '收起' : '查看全文'}</Text>
                    ) : null}
                  </View>
                </View>
                {row.description ? <Text style={styles.desc}>{row.description}</Text> : null}
                {hubSkillSubtitle(row) ? <Text style={styles.sub}>{hubSkillSubtitle(row)}</Text> : null}
                {row.status === 'rejected' && row.review_note ? (
                  <Text style={styles.sub}>{`审核备注：${row.review_note}`}</Text>
                ) : null}
              </Pressable>

              {expanded ? (
                <View testID={`hub-skill-preview-${row.slug}`} style={styles.previewBox}>
                  <View style={styles.previewHeader}>
                    <Text style={styles.sub}>SKILL.md 正文</Text>
                    {detail ? (
                      <Pressable
                        testID={`hub-skill-copy-${row.slug}`}
                        accessibilityRole="button"
                        onPress={() => void handleCopyContent(row.skill_id, detail.content)}
                        style={({ pressed }) => [styles.ghostBtn, pressed && { opacity: 0.7 }]}
                      >
                        <Ionicons name="copy-outline" size={14} color={colors.text} />
                        <Text style={styles.ghostBtnText}>{copiedId === row.skill_id ? '已复制' : '复制正文'}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {loadingDetail ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                      <ActivityIndicator size="small" color={colors.accent} />
                      <Text style={styles.sub}>正在加载技能正文…</Text>
                    </View>
                  ) : null}
                  {errDetail ? (
                    <Text style={{ color: colors.failed, fontSize: type.small }}>{errDetail}</Text>
                  ) : null}
                  {detail ? (
                    <MarkdownMessage>{stripFrontmatter(detail.content)}</MarkdownMessage>
                  ) : null}
                </View>
              ) : null}

              {canInstallRow || canAutoSyncRow || canReviewRow ? (
                <View style={styles.actionRow}>
                  {canInstallRow ? (
                    <Pressable
                      testID={`hub-skill-install-${row.slug}`}
                      accessibilityRole="button"
                      onPress={() => void openInstallModal(row)}
                      style={({ pressed }) => [styles.ghostBtn, pressed && { opacity: 0.7 }]}
                    >
                      <Ionicons name="download-outline" size={14} color={colors.text} />
                      <Text style={styles.ghostBtnText}>安装到节点</Text>
                    </Pressable>
                  ) : null}

                  {canAutoSyncRow ? (
                    <Pressable
                      testID={`hub-skill-autosync-${row.slug}`}
                      accessibilityRole="switch"
                      accessibilityState={{ checked: autoSync, disabled: busy }}
                      disabled={busy}
                      onPress={() => void handleToggleAutoSync(row)}
                      style={({ pressed }) => [
                        styles.switchPill,
                        autoSync && styles.switchPillOn,
                        (pressed || busy) && { opacity: 0.7 },
                      ]}
                    >
                      <View style={[styles.switchDot, autoSync && styles.switchDotOn]} />
                      <Text style={{ color: autoSync ? colors.accent : colors.textSecondary, fontSize: type.small }}>
                        全网节点同步
                      </Text>
                    </Pressable>
                  ) : null}

                  {canReviewRow ? (
                    <>
                      <TextInput
                        testID={`hub-skill-review-note-${row.slug}`}
                        value={reviewNotes[row.skill_id] ?? ''}
                        onChangeText={val => setReviewNotes(prev => ({ ...prev, [row.skill_id]: val }))}
                        placeholder="审核备注（选填）"
                        placeholderTextColor={colors.textMuted}
                        style={styles.reviewNoteInput}
                      />
                      <Pressable
                        testID={`hub-skill-approve-${row.slug}`}
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => void handleReview(row, 'published')}
                        style={({ pressed }) => [styles.primaryBtn, { height: 30 }, (pressed || busy) && { opacity: 0.7 }]}
                      >
                        <Text style={styles.primaryBtnText}>{busy ? '处理中…' : '通过并发布'}</Text>
                      </Pressable>
                      <Pressable
                        testID={`hub-skill-reject-${row.slug}`}
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => void handleReview(row, 'rejected')}
                        style={({ pressed }) => [styles.dangerBtn, (pressed || busy) && { opacity: 0.7 }]}
                      >
                        <Text style={styles.dangerBtnText}>拒绝</Text>
                      </Pressable>
                    </>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        }) : null}
      </ScrollView>

      {/* 新建技能弹窗 */}
      {createOpen ? (
        <DialogFrame
          testID="hub-skill-create-modal"
          title="新建技能"
          closeLabel="关闭新建技能弹窗"
          maxWidth={560}
          onClose={() => { if (!creating) setCreateOpen(false); }}
          footer={(
            <View style={styles.dialogFooterRow}>
              <Pressable
                accessibilityRole="button"
                disabled={creating}
                onPress={() => setCreateOpen(false)}
                style={styles.ghostBtn}
              >
                <Text style={styles.ghostBtnText}>取消</Text>
              </Pressable>
              <Pressable
                testID="hub-skill-form-submit"
                accessibilityRole="button"
                disabled={creating}
                onPress={() => void handleCreateSubmit()}
                style={({ pressed }) => [styles.primaryBtn, (pressed || creating) && { opacity: 0.7 }]}
              >
                <Text style={styles.primaryBtnText}>
                  {creating ? '提交中…' : isReviewer ? '发布技能' : '提交审核'}
                </Text>
              </Pressable>
            </View>
          )}
        >
          <View>
            <Text style={styles.fieldLabel}>名称</Text>
            <TextInput
              testID="hub-skill-form-name"
              value={formName}
              onChangeText={val => {
                setFormName(val);
                if (!slugTouched) setFormSlug(suggestSlugFromName(val));
              }}
              placeholder="例如：代码评审清单"
              placeholderTextColor={colors.textMuted}
              style={styles.textInput}
            />
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
            <View style={{ flex: 2, minWidth: 160 }}>
              <Text style={styles.fieldLabel}>标识（slug）</Text>
              <TextInput
                testID="hub-skill-form-slug"
                value={formSlug}
                onChangeText={val => { setSlugTouched(true); setFormSlug(val); }}
                placeholder="例如：code-review"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                style={[styles.textInput, { fontFamily: MONO }]}
              />
            </View>
            <View style={{ flex: 1, minWidth: 100 }}>
              <Text style={styles.fieldLabel}>版本号</Text>
              <TextInput
                testID="hub-skill-form-version"
                value={formVersion}
                onChangeText={setFormVersion}
                placeholder="1.0.0"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                style={[styles.textInput, { fontFamily: MONO }]}
              />
            </View>
          </View>
          <View>
            <Text style={styles.fieldLabel}>简介（选填）</Text>
            <TextInput
              testID="hub-skill-form-desc"
              value={formDesc}
              onChangeText={setFormDesc}
              placeholder="一句话说明这个技能帮节点做什么"
              placeholderTextColor={colors.textMuted}
              style={styles.textInput}
            />
          </View>
          <View>
            <Text style={styles.fieldLabel}>技能正文（SKILL.md）</Text>
            <TextInput
              testID="hub-skill-form-content"
              value={formContent}
              onChangeText={setFormContent}
              placeholder={'---\nname: code-review\ndescription: 简要说明\n---\n\n# 使用步骤\n1. ...'}
              placeholderTextColor={colors.textMuted}
              multiline
              style={styles.textArea}
            />
          </View>
          {isReviewer ? (
            <Pressable
              testID="hub-skill-form-autosync"
              accessibilityRole="switch"
              accessibilityState={{ checked: formAutoSync }}
              onPress={() => setFormAutoSync(v => !v)}
              style={[styles.switchPill, formAutoSync && styles.switchPillOn, { alignSelf: 'flex-start' }]}
            >
              <View style={[styles.switchDot, formAutoSync && styles.switchDotOn]} />
              <Text style={{ color: formAutoSync ? colors.accent : colors.textSecondary, fontSize: type.small }}>
                发布后自动同步到全网节点
              </Text>
            </Pressable>
          ) : (
            <Text style={styles.hint}>提交后将进入待审核列表，管理员通过后全网可见。</Text>
          )}
          {formError ? (
            <Text testID="hub-skill-form-error" style={{ color: colors.failed, fontSize: type.small }}>{formError}</Text>
          ) : null}
        </DialogFrame>
      ) : null}

      {/* 安装到节点弹窗 */}
      {installSkill ? (
        <DialogFrame
          testID="hub-skill-install-modal"
          title={`安装「${installSkill.name || installSkill.slug}」到节点`}
          closeLabel="关闭安装到节点弹窗"
          maxWidth={540}
          onClose={() => { if (!installing) setInstallSkill(null); }}
          footer={(
            <View style={styles.dialogFooterRow}>
              <Pressable
                accessibilityRole="button"
                disabled={installing}
                onPress={() => setInstallSkill(null)}
                style={styles.ghostBtn}
              >
                <Text style={styles.ghostBtnText}>关闭</Text>
              </Pressable>
              <Pressable
                testID="hub-skill-install-confirm"
                accessibilityRole="button"
                disabled={installing || selectedNodes.length === 0}
                onPress={() => void handleInstallConfirm()}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  (pressed || installing || selectedNodes.length === 0) && { opacity: 0.55 },
                ]}
              >
                <Text style={styles.primaryBtnText}>
                  {installing ? '正在安装…' : `开始安装 (${selectedNodes.length})`}
                </Text>
              </Pressable>
            </View>
          )}
        >
          {nodesLoading ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={styles.sub}>正在加载本网在线节点…</Text>
            </View>
          ) : null}
          {nodesError ? (
            <Text style={{ color: colors.failed, fontSize: type.small }}>{nodesError}</Text>
          ) : null}
          {!nodesLoading && !nodesError && nodeOptions.length === 0 ? (
            <Text style={styles.sub}>当前网络没有可安装的在线节点。</Text>
          ) : null}
          {!nodesLoading && nodeOptions.length > 0 ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={styles.sub}>{`选择目标在线节点（共 ${nodeOptions.length} 个）`}</Text>
                <Pressable
                  testID="hub-skill-install-select-all"
                  accessibilityRole="button"
                  disabled={installing}
                  onPress={() => {
                    if (selectedNodes.length === nodeOptions.length) setSelectedNodes([]);
                    else setSelectedNodes(nodeOptions.map(n => n.node_id));
                  }}
                >
                  <Text style={styles.toggleText}>
                    {selectedNodes.length === nodeOptions.length ? '取消全选' : '全选在线节点'}
                  </Text>
                </Pressable>
              </View>
              <View style={{ gap: spacing.xs }}>
                {nodeOptions.map(n => {
                  const picked = selectedNodes.includes(n.node_id);
                  const prog = installProgress[n.node_id];
                  const msg = prog ? nodeSkillOpMessage(prog.status, 'install', prog.error) : null;
                  return (
                    <Pressable
                      key={n.node_id}
                      testID={`hub-skill-install-node-${n.alias}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: picked, disabled: installing }}
                      disabled={installing}
                      onPress={() => toggleNodeSelection(n.node_id)}
                      style={[styles.nodeRow, picked && styles.nodeRowSelected]}
                    >
                      <Ionicons
                        name={picked ? 'checkbox' : 'square-outline'}
                        size={18}
                        color={picked ? colors.accent : colors.textMuted}
                      />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ color: colors.text, fontSize: type.small, fontWeight: weight.strong }} numberOfLines={1}>
                          {n.alias}
                        </Text>
                        {n.runtime ? <Text style={styles.slugTag}>{n.runtime}</Text> : null}
                      </View>
                      {msg ? (
                        <Text
                          testID={`hub-skill-install-status-${n.alias}`}
                          style={{
                            fontSize: type.small,
                            color: msg.tone === 'ok' ? colors.running : msg.tone === 'error' ? colors.failed : colors.textSecondary,
                          }}
                        >
                          {msg.text}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}
        </DialogFrame>
      ) : null}
    </View>
  );
}
