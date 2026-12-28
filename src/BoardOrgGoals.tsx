import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import DialogFrame from './DialogFrame';
import MarkdownMessage from './MarkdownMessage';
import { colors, radius, spacing, type as font, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-agent-org';
import './i18n-project-doc';
import type { HubConfig } from './api';
import { fetchOrg } from './org-api';
import { fetchOrgGoalDetail, fetchOrgGoals, onOrgGoalSaved, orgGoalsCacheKey, type OrgGoalDetail } from './org-goals';
import { listProjectCatalog } from './requirements-hub';
import type { RequirementProject } from './requirements-model';
import { legacyBoardGoals, orderBoardGoals, type BoardGoal, type BoardGoals } from './board-org-goals';

type Catalog = Awaited<ReturnType<typeof listProjectCatalog>>;

async function readGoals(cfg: HubConfig, network: string, catalog: Catalog) {
  if (catalog?.goals) return catalog.goals;
  const snapshot = await fetchOrgGoals(cfg, network, true);
  if (!snapshot) return null;
  const needNames = Object.values(snapshot.departments).some(g => g.goal || g.has_doc);
  const tree = needNames ? await fetchOrg(cfg, network) : null;
  if (needNames && !tree) throw new Error('missing_goal_tree');
  return legacyBoardGoals(snapshot, tree?.departments ?? [], catalog?.projects ?? []);
}

// ScopedRequirementBoard remounts on account, token, server or network change.
// Opening the board uses its existing project read. No timer, no per-row requests.
export default function BoardOrgGoals({ cfg, catalog, project, narrow, children }: {
  cfg: HubConfig; catalog: Catalog; project?: RequirementProject; narrow: boolean; children?: ReactNode;
}) {
  const { t } = useTranslation();
  const styles = makeStyles();
  const network = cfg.networkId;
  const [data, setData] = useState<BoardGoals | null>(catalog?.goals ?? null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState<string | null>(null);
  const refresh = () => setRevision(v => v + 1);
  useEffect(() => {
    if (!network) return;
    const key = orgGoalsCacheKey(cfg, network);
    const off = onOrgGoalSaved(k => { if (k === key) refresh(); });
    const state = AppState.addEventListener('change', s => { if (s === 'active') refresh(); });
    return () => { off(); state.remove(); };
  }, [network, cfg.serverUrl, cfg.token]);
  useEffect(() => {
    if (!network) return;
    let live = true;
    const load = async () => {
      // A restricted member may read organization goals even when the project list is forbidden.
      const source = revision && catalog?.goals ? await listProjectCatalog(cfg).catch(() => null) : catalog;
      return readGoals(cfg, network, source);
    };
    void load().then(result => {
      if (!live) return;
      setData(result);
      setError(false);
      if (!result?.entries.length) setSelection(null);
    }).catch(() => {
      if (live) { setData(null); setSelection(null); setError(true); }
    });
    return () => { live = false; };
  }, [catalog, revision, cfg.serverUrl, cfg.token, network]);
  const { ordered, primary } = useMemo(() => data ? orderBoardGoals(data, project)
    : { ordered: [], primary: null }, [data, project]);
  const label = (g: BoardGoal) => g.scope_id === 'root' ? t('orgGoal.rootLabel') : g.path.join(' / ') || g.name;
  if (!network || !ordered.length) return <>
    {error && <Pressable accessibilityRole="button" testID="board-goal-retry" onPress={refresh} style={styles.action}>
      <Text style={{ color: colors.accent }}>{t('projDoc.retryGoals')}</Text>
    </Pressable>}
    {children}
  </>;

  const selected = ordered.find(g => g.scope_id === selection);
  const title = t('projDoc.orgGoals');
  const summary = primary
    ? [primary.scope_id !== 'root' && primary.name, primary.goal || t('projDoc.priorities')].filter(Boolean).join(' · ')
    : ordered.slice(0, 3).map(label).join(' · ');
  return <>
    <Pressable testID="board-org-goals" accessibilityRole="button" accessibilityLabel={title + ' ' + summary}
      onPress={() => { setSelection(primary?.scope_id ?? ''); refresh(); }}
      style={({ pressed }) => [styles.bar, { marginHorizontal: narrow ? spacing.md : spacing.lg,
        borderColor: colors.border, backgroundColor: pressed ? colors.tonalBg : colors.card }]}>
      <Ionicons name="flag-outline" size={16} color={colors.accent} />
      <View style={[styles.summary, !narrow && styles.wide]}>
        <Text style={{ color: colors.accent, fontSize: font.small, fontWeight: weight.strong }}>{title}</Text>
        <Text style={{ color: colors.text, fontSize: font.body, flexShrink: 1 }} numberOfLines={1}>{summary}</Text>
      </View>
      {ordered.length > 1 && <Text style={{ color: colors.textSecondary, fontSize: font.small }}>
        {t('projDoc.goalCount', { count: ordered.length })}
      </Text>}
      <Ionicons name="chevron-forward" size={15} color={colors.textMuted} />
    </Pressable>
    {selection !== null && (
      <DialogFrame key={selection} testID="board-goal-dialog" title={title}
        closeLabel={t('agentOrg.close')} onClose={() => setSelection(null)} maxWidth={570} compact={narrow} trapFocus
        footer={selected && ordered.length > 1 ? (
          <Pressable testID="board-goal-all" accessibilityRole="button" onPress={() => setSelection('')} style={styles.action}>
            <Text style={{ color: colors.accent, fontWeight: weight.medium }}>{t('projDoc.allGoals')}</Text>
          </Pressable>
        ) : undefined}>
        {selected ? (
          <GoalDetail cfg={cfg} network={network} entry={selected} name={label(selected)} />
        ) : ordered.map(g => (
          <Pressable testID={'board-goal-' + g.scope_id} key={g.scope_id} accessibilityRole="button"
            onPress={() => setSelection(g.scope_id)}
            style={({ pressed }) => [styles.row, { borderColor: colors.border, backgroundColor: pressed ? colors.tonalBg : undefined }]}>
            <View style={styles.summary}>
              <Text style={{ color: colors.textSecondary, fontSize: font.small }}>{label(g)}</Text>
              <Text style={{ color: colors.text, fontSize: font.body, fontWeight: weight.medium }}>{g.goal || t('projDoc.priorities')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
          </Pressable>
        ))}
      </DialogFrame>
    )}
    {(project?.goal || project?.hasDoc || project?.doc) ? children : null}
  </>;
}

function GoalDetail({ cfg, network, entry, name }: { cfg: HubConfig; network: string; entry: BoardGoal; name: string }) {
  const { t } = useTranslation();
  const styles = makeStyles();
  const [detail, setDetail] = useState<OrgGoalDetail | null>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    setDetail(undefined);
    void fetchOrgGoalDetail(cfg, network, entry.scope_id).catch(() => null).then(d => { if (live) setDetail(d); });
    return () => { live = false; };
  }, [cfg.serverUrl, cfg.token, network, entry.scope_id, entry.updated_at, entry.goal, attempt]);
  return <View testID="board-goal-detail" style={{ gap: spacing.md }}>
    <Text style={{ color: colors.accent, fontSize: font.small, fontWeight: weight.strong }}>{name}</Text>
    {detail === undefined ? <ActivityIndicator color={colors.accent} /> : detail === null ? (
      <Pressable testID="board-goal-detail-retry" accessibilityRole="button" onPress={() => retry(n => n + 1)} style={styles.action}>
        <Text style={{ color: colors.accent }}>{t('projDoc.retryGoals')}</Text>
      </Pressable>
    ) : <>
      {detail.goal && <Text style={{ color: colors.text, fontSize: font.heading, fontWeight: weight.strong }}>{detail.goal}</Text>}
      {detail.doc && <View style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textSecondary, fontSize: font.small }}>{t('projDoc.priorities')}</Text>
        <MarkdownMessage>{detail.doc}</MarkdownMessage>
      </View>}
      {!detail.goal && !detail.doc && <Text style={{ color: colors.textSecondary }}>{t('projDoc.goalCleared')}</Text>}
    </>}
  </View>;
}

const makeStyles = () => StyleSheet.create({
  bar: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, marginBottom: spacing.sm },
  summary: { flex: 1, minWidth: 0, gap: 3 },
  wide: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.md,
    gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  action: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
