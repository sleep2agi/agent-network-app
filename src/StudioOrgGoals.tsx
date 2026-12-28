import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { HubConfig } from './api';
import { fetchOrg } from './org-api';
import type { Department } from './org-model';
import { fetchAuthMe } from './user-admin-api';
import { currentNetworkRow } from './user-admin';
import { fetchOrgGoals, orgGoalsCacheKey, peekOrgGoals, onOrgGoalSaved, ORG_ROOT_SCOPE_ID as ROOT, type OrgGoalsSnapshot } from './org-goals';
import { studioGoalScopes } from './studio-goal-scopes';
import OrgGoalCard from './OrgGoalCard';
import DialogFrame from './DialogFrame';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors } from './theme';

export default function StudioOrgGoals({ cfg, network, wide, tint }: { cfg: HubConfig; network: string; wide: boolean; tint: string }) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<OrgGoalsSnapshot | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [admin, setAdmin] = useState(false);
  const [scope, setScope] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    const off = onOrgGoalSaved(key => {
      if (key === orgGoalsCacheKey(cfg, network)) setSnapshot(peekOrgGoals(cfg, network));
    });
    setFailed(false);
    void fetchOrgGoals(cfg, network, true).then(async goals => {
      if (!live || !goals) return;
      setSnapshot(goals);
      const [me, org] = await Promise.all([fetchAuthMe(cfg).catch(() => null), fetchOrg(cfg, network).catch(() => null)]);
      if (!live) return;
      const role = currentNetworkRow(me, network)?.member_role;
      setAdmin(role === 'owner' || role === 'admin');
      setDepartments(org?.departments ?? []);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; off(); };
  }, [cfg.serverUrl, cfg.token, network, attempt]);
  const scopes = snapshot ? studioGoalScopes(snapshot, departments, admin) : [];
  if (!scopes.length && !failed) return null;
  const selected = scope && scopes.includes(scope) ? scope : scopes[0];
  const first = scopes.find(id => (id === ROOT ? snapshot?.root : snapshot?.departments[id])?.goal);
  const summary = first === ROOT ? snapshot?.root.goal : first && snapshot?.departments[first]?.goal;
  const label = t('projDoc.orgGoals');
  const note = failed ? t('projDoc.retryGoals') : summary || (scopes.some(id => (id === ROOT ? snapshot?.root : snapshot?.departments[id])?.has_doc) ? label : t('orgGoal.write'));
  const name = (id: string) => id === ROOT ? t('orgGoal.rootTitle') : departments.find(d => d.id === id)?.name || id;
  return <>
    <Pressable testID="studio-org-goals" accessibilityRole="button" accessibilityLabel={`${label}: ${note}`}
      onPress={() => failed ? setAttempt(n => n + 1) : setScope(first || scopes[0])}
      style={{ minWidth: 44, minHeight: 44, maxWidth: wide ? 156 : 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
      <Ionicons name="flag-outline" size={16} color={tint} />
      {wide && <Text numberOfLines={1} style={{ color: tint, flexShrink: 1, fontSize: 12 }}>{note}</Text>}
    </Pressable>
    {scope && snapshot && selected && <DialogFrame testID="studio-org-goals-dialog" title={label} closeLabel={t('agentOrg.close')} onClose={() => setScope(null)} maxWidth={560}>
      {scopes.length > 1 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {scopes.map(id => <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: id === selected }} onPress={() => setScope(id)}
          style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: id === selected ? colors.accent : colors.textSecondary }}>{name(id)}</Text></Pressable>)}
      </View>}
      <OrgGoalCard key={selected} cfg={cfg} networkId={network} scopeId={selected} scopeName={name(selected)} snapshot={snapshot}
        departments={departments} placed={[]} canManageStructure={admin} onSaved={() => setSnapshot(peekOrgGoals(cfg, network))} />
    </DialogFrame>}
  </>;
}
