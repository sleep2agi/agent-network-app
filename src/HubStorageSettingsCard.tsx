import './i18n-hub-storage';
import { t as tr } from './i18n';
import { useTranslation } from './i18n-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from './ui-text';
import { colors, mixHex, onThemeChange, radius, spacing } from './theme';
import { buttonStyle, buttonTextStyle } from './elevation';
import { AppSwitch } from './AppSwitch';
import { Ionicons } from './icons';
import { SettingsGroup, SettingsRow } from './settings-kit';
import DialogFrame from './DialogFrame';
import { displayHubAddress } from './mask-hub-address';
import { openExternal } from './open-external';
import type { HubConfig } from './api';
import {
  canManageHubStorage,
  clearHubStorageConfig,
  getHubStorageSnapshot,
  initialHubStorageForm,
  mergeHubStorageWrite,
  refreshHubStorageConfig,
  saveHubStorageConfig,
  SELECTABLE_HUB_STORAGE_PROVIDERS,
  subscribeHubStorage,
  testHubStorageConfig,
  type HubStorageAdminForm,
  type HubStorageConfigState,
  type HubStorageProvider,
  type HubStorageRepoType,
} from './hub-storage';

const REPO_TYPES: readonly HubStorageRepoType[] = ['dataset', 'model'];
const providerIcons = { s3: 'cube-outline', oss: 'layers-outline', modelscope: 'git-branch-outline' } as const;
const MODELSCOPE_CREATE_DATASET_URL = 'https://modelscope.cn/datasets/create';
const MODELSCOPE_CREATE_MODEL_URL = 'https://modelscope.cn/models/create';
const MODELSCOPE_ACCESS_TOKEN_URL = 'https://modelscope.cn/my/myaccesstoken';

function providerLabel(provider: HubStorageProvider): string {
  if (provider === 'oss') return tr('hubStorage.providerOss');
  if (provider === 's3') return tr('hubStorage.providerS3');
  return tr('hubStorage.providerModelScope');
}

export function useManagedStorage(cfg: HubConfig) {
  const hub = useSyncExternalStore(subscribeHubStorage, getHubStorageSnapshot, getHubStorageSnapshot);
  return canManageHubStorage(cfg) ? hub : null;
}

function Status({ hub, testID }: { hub: HubStorageConfigState; testID?: string }) {
  const color = hub.enabled ? colors.running : colors.textSecondary;
  return (
    <View style={[s.badge, { backgroundColor: mixHex(colors.card, color, 0.1) }]} testID={testID}>
      <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: color }} />
      <Text style={{ color, fontSize: 12, fontWeight: '600' }}>{tr(!hub.configured ? 'hubStorage.empty' : hub.enabled ? 'hubStorage.on' : 'hubStorage.off')}</Text>
    </View>
  );
}

type EntryProps = { cfg: HubConfig; placement: 'nav' | 'daemon' | 'mobile' | 'server' | 'settings' | 'features' };

/** All launchers open the same server editor. Losing permission also unmounts the private draft. */
export function HubStorageEntry(props: EntryProps) {
  const hub = useManagedStorage(props.cfg);
  return hub ? <StorageLauncher {...props} hub={hub} /> : null;
}

function StorageLauncher({ cfg, placement, hub }: EntryProps & { hub: HubStorageConfigState }) {
  useTranslation();
  const [openedFor, setOpenedFor] = useState<HubConfig | null>(null);
  const nav = placement === 'nav' || placement === 'daemon';
  const title = tr('hubStorage.title');
  const trigger = { testID: placement + '-storage-entry', onPress: () => setOpenedFor(cfg) };
  return <>
    {placement === 'features' ? (
      <SettingsRow {...trigger} label={tr('hubStorage.fileRelay')} icon="cloud-upload-outline" />
    ) : placement === 'settings' ? (
      <SettingsGroup>
        <SettingsRow {...trigger} label={title} icon="cloud-upload-outline" value={tr('nav.server')} />
      </SettingsGroup>
    ) : (
      <Pressable {...trigger} accessibilityRole="button" style={({ pressed }) => [
        nav ? s.nav : s.entry, placement === 'mobile' && s.inset, placement === 'daemon' && { marginHorizontal: spacing.sm }, pressed && s.pressed,
      ]}>
        <View style={placement === 'nav' ? s.navMark : !nav && s.mark}>
          <Ionicons name="cloud-upload-outline" size={nav ? 18 : 21} color={nav ? colors.textSecondary : colors.accent} />
        </View>
        <View style={s.grow}>
          <Text style={nav ? s.navText : s.title}>{title}</Text>
          {!nav && <Text style={s.hint}>{hub.configured ? providerLabel(hub.provider) : tr('hubStorage.providers')}</Text>}
        </View>
        {!nav && <><Status hub={hub} /><Ionicons name="chevron-forward" size={16} color={colors.textMuted} /></>}
      </Pressable>
    )}
    {openedFor && canManageHubStorage(openedFor) && <HubStorageSettingsCard cfg={cfg} hub={hub} onClose={() => setOpenedFor(null)} />}
  </>;
}

type Feedback = { tone: 'ok' | 'warn' | 'err'; text: string };

// Provider errors can contain credentials or signed URLs. Only render local, actionable copy.
function errorCopy(code?: string) {
  if (code === 'network') return tr('hubStorage.err.network');
  if (code === 'public_storage_forbidden') return tr('hubStorage.adminFooter');
  if (code === 'auth_required' || code === 'forbidden' || code === 'http_403') return tr('hubStorage.err.permission');
  if (code === 'vault_unavailable') return tr('hubStorage.vaultMissing');
  return tr('hubStorage.err.review');
}

function HubStorageSettingsCard({ cfg, hub, onClose }: { cfg: HubConfig; hub: HubStorageConfigState; onClose: () => void }) {
  const { width } = useWindowDimensions();
  const narrow = width < 560;
  const [draft, setDraft] = useState<HubStorageAdminForm | null>(null);
  const [customize, setCustomize] = useState(false);
  const [advanced, setAdvanced] = useState(!!hub.endpoint);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | 'clear' | 'toggle' | null>(null);
  const [msg, setMsg] = useState<Feedback | null>(null);
  const [focus, setFocus] = useState('');
  const form = draft ?? initialHubStorageForm(hub);
  const managed = hub.source === 'hub_managed';
  const showForm = !managed || customize;
  const pairedRepo = width >= 375;
  const ms = form.provider === 'modelscope';
  const oss = form.provider === 'oss';
  const reuse = hub.configured && !managed && hub.provider === form.provider;
  const tail = !managed && hub.configured && /^[.…•*\s]*([a-zA-Z0-9_-]{4})$/.exec(hub.keyHint)?.[1];
  const clearLabel = tr(hub.hubManagedAvailable ? 'hubStorage.resetToManaged' : 'hubStorage.clear');

  useEffect(() => { void refreshHubStorageConfig(cfg); }, [cfg]);

  function change(patch: Partial<HubStorageAdminForm>) {
    setDraft({ ...form, ...patch });
    setMsg(null);
    setConfirm(false);
  }

  async function run(action: NonNullable<typeof busy>, next = form) {
    if (busy || !canManageHubStorage(cfg)) return;
    const merged = action === 'clear' || (action === 'test' && !showForm) ? null : mergeHubStorageWrite(hub, next);
    if (merged && !merged.ok) {
      setMsg({ tone: 'err', text: tr(merged.reasonKey) });
      return;
    }
    setBusy(action);
    setMsg(null);
    setConfirm(false);
    try {
      if (action === 'test') {
        const res = await testHubStorageConfig(cfg, merged?.body);
        if (res.visibility === 'public') setMsg({ tone: 'err', text: tr('hubStorage.adminFooter') });
        else if (!res.ok) setMsg({ tone: 'err', text: errorCopy(res.error) });
        else if (res.warning || res.visibility === 'unknown') setMsg({ tone: 'warn', text: tr('hubStorage.testWarn') });
        else setMsg({ tone: 'ok', text: tr('hubStorage.testOk', { ms: res.latencyMs }) });
        return;
      }
      if (!merged && action !== 'clear') return;
      const res = merged ? await saveHubStorageConfig(cfg, merged.body) : await clearHubStorageConfig(cfg);
      if (!res.ok) { setMsg({ tone: 'err', text: errorCopy(res.error) }); return; }
      setDraft(null);
      setCustomize(false);
      setMsg({ tone: 'ok', text: action === 'clear'
        ? tr(res.state.source === 'hub_managed' ? 'hubStorage.restoredManaged' : 'hubStorage.cleared')
        : tr('hubStorage.saved', { mb: Math.round(res.state.maxFileBytes / (1024 * 1024)) }) });
    } finally {
      setBusy(null);
    }
  }

  function field(
    id: string,
    key: keyof HubStorageAdminForm,
    label: string,
    placeholder = '',
    secret = false,
    guide?: { hint: string; hintTestID: string; linkLabel: string; linkUrl: string; linkTestID: string },
  ) {
    return (
      <View style={[s.field, key === 'revision' && pairedRepo && s.revision]}>
        <View style={s.labelRow}>
          <Text style={s.label}>{label}</Text>
          {guide && (
            <Pressable
              testID={guide.linkTestID}
              accessibilityRole="link"
              accessibilityLabel={guide.linkLabel}
              hitSlop={8}
              onPress={() => { void openExternal(guide.linkUrl).catch(() => {}); }}
              style={({ pressed }) => [s.guideLink, pressed && s.pressed]}
            >
              <Text style={s.guideLinkText}>{guide.linkLabel}</Text>
            </Pressable>
          )}
        </View>
        <TextInput testID={id} accessibilityLabel={label} value={String(form[key])}
          onChangeText={value => change({ [key]: value })} editable={!busy}
          placeholder={secret && reuse ? tr('hubStorage.keep') : placeholder}
          secureTextEntry={secret} autoComplete="off" autoCorrect={false} autoCapitalize="none"
          keyboardType={key === 'maxFileMb' ? 'number-pad' : 'default'}
          onFocus={() => setFocus(id)} onBlur={() => setFocus('')}
          style={[s.input, focus === id && s.selected]} placeholderTextColor={colors.textMuted} />
        {guide && <Text testID={guide.hintTestID} style={s.hint}>{guide.hint}</Text>}
      </View>
    );
  }

  const pair = narrow ? s.stack : s.pair;
  const tone = msg?.tone === 'err' ? colors.failed : msg?.tone === 'warn' ? colors.blocked : colors.running;
  const statusText = managed ? tr('hubStorage.managed') : tail ? tr('hubStorage.tail', { tail }) : null;
  // Only an unchanged, saved configuration can be switched immediately.
  const immediate = !managed && hub.configured && !draft;
  const footer = (
    <View style={{ gap: spacing.sm }}>
      {msg && <View accessibilityLiveRegion="polite" testID="hub-storage-msg" style={s.line}>
        <Ionicons name={msg.tone === 'ok' ? 'checkmark-circle' : 'alert-circle'} color={tone} size={17} />
        <Text style={[s.hint, s.grow, { color: colors.text }]}>{msg.text}</Text>
      </View>}
      <View style={s.line}>
        <Pressable accessibilityRole="button" testID={showForm ? 'hub-storage-test' : 'hub-storage-test-managed'}
          disabled={!!busy} onPress={() => void run('test')}
          style={({ pressed }) => [s.action, pressed && s.pressed, !!busy && s.dim]}>
          <Text style={buttonTextStyle('secondary')}>{tr(busy === 'test' ? 'hubStorage.testing' : 'hubStorage.test')}</Text>
        </Pressable>
        {showForm && <Pressable accessibilityRole="button" testID="hub-storage-save"
          disabled={!!busy || !hub.vaultReady} onPress={() => void run('save')}
          style={({ pressed }) => [s.action, s.primary, pressed && s.pressed, (!!busy || !hub.vaultReady) && s.dim]}>
          <Text style={buttonTextStyle('primary')}>{tr(busy === 'save' ? 'hubStorage.saving' : 'hubStorage.save')}</Text>
        </Pressable>}
      </View>
    </View>
  );

  return (
    <DialogFrame testID="hub-storage" sectioned trapFocus maxWidth={660} bottomSheet={narrow}
      title={tr('hubStorage.title')} subtitleLayout="stacked"
      subtitle={tr('nav.server') + '  /  ' + displayHubAddress(cfg.serverUrl, false)}
      closeLabel={tr('hubStorage.close')} onClose={onClose} footer={footer}>
      <View style={s.body}>
        <View style={s.line} testID="hub-storage-status-row">
          <View style={s.grow}>
            <View style={[s.line, { flexWrap: 'wrap' }]}>
              <Text style={s.title}>{hub.configured ? providerLabel(hub.provider) : tr('hubStorage.enableSwitch')}</Text>
              <Status hub={hub} testID="hub-storage-status" />
            </View>
            <Text style={s.hint}>{statusText || tr('hubStorage.scope')}</Text>
          </View>
          {showForm && <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <AppSwitch testID="hub-storage-enable-switch" accessibilityLabel={tr('hubStorage.enableSwitch')}
              disabled={!!busy} value={form.enabled} onValueChange={enabled => immediate
                ? void run('toggle', { ...form, enabled }) : change({ enabled })} />
            {!immediate && <Text style={s.hint}>{tr(form.enabled ? 'hubStorage.pendingOn' : 'hubStorage.pendingOff')}</Text>}
          </View>}
        </View>
        {managed && (
          <View testID="hub-storage-managed-summary">
            <Text style={s.hint}>{tr('hubStorage.hubManagedSummary', {
              target: hub.provider === 'modelscope' ? hub.repoId : [hub.bucket, hub.region].filter(Boolean).join(' · '),
              mb: Math.round(hub.maxFileBytes / (1024 * 1024)),
            })}</Text>
            <Pressable testID="hub-storage-customize-toggle" accessibilityRole="button" accessibilityState={{ expanded: customize }} aria-expanded={customize}
              disabled={!!busy} onPress={() => { setCustomize(!customize); setMsg(null); setDraft(null); }} style={s.link}>
              <Text style={s.linkText}>{tr(customize ? 'hubStorage.customizeHide' : 'hubStorage.customizeShowPhone')}</Text>
            </Pressable>
          </View>
        )}
        {showForm && <View testID="hub-storage-admin-form" style={s.form}>
          {!hub.vaultReady && <Text style={[s.hint, { color: colors.failed }]}>{tr('hubStorage.vaultMissing')}</Text>}
          <View style={{ gap: spacing.sm }}>
            <Text style={s.label}>{tr('hubStorage.providerLabel')}</Text>
            <View style={s.line}>
              {SELECTABLE_HUB_STORAGE_PROVIDERS.map(p => {
                const selected = form.provider === p;
                return <Pressable key={p} testID={'hub-storage-provider-' + p} accessibilityRole="radio"
                  accessibilityLabel={providerLabel(p)} accessibilityState={{ checked: selected }} aria-checked={selected} disabled={!!busy}
                  onPress={() => {
                    if (!selected) change({ provider: p, apiToken: '', accessKeyId: '', accessKeySecret: '',
                      endpoint: hub.provider === p ? hub.endpoint : '', region: hub.provider === p ? hub.region : '' });
                  }}
                  style={({ pressed }) => [s.provider, selected && s.selected, pressed && s.pressed]}>
                  <Ionicons name={providerIcons[p]} size={21} color={selected ? colors.accent : colors.textSecondary} />
                  <Text style={[s.label, selected && s.linkText, narrow && { fontSize: 12 }]}>{p === 'modelscope' ? 'ModelScope' : providerLabel(p)}</Text>
                  {selected && <View style={s.check}><Ionicons name="checkmark-circle" size={15} color={colors.accent} /></View>}
                </Pressable>;
              })}
            </View>
            <Text style={s.hint} testID={ms ? 'hub-storage-modelscope-hint' : undefined}>{tr(ms ? 'hubStorage.modelscopeRelayHint' : 'hubStorage.directHint')}</Text>
          </View>

          {ms ? <>
            {field('hub-storage-repo-id', 'repoId', tr('hubStorage.repoIdLabel'), tr('hubStorage.repoIdPlaceholder'), false, {
              hint: tr('hubStorage.repoIdGuide'),
              hintTestID: 'hub-storage-ms-repo-guide',
              linkLabel: tr(form.repoType === 'model' ? 'hubStorage.createModelLink' : 'hubStorage.createDatasetLink'),
              linkUrl: form.repoType === 'model' ? MODELSCOPE_CREATE_MODEL_URL : MODELSCOPE_CREATE_DATASET_URL,
              linkTestID: 'hub-storage-ms-repo-link',
            })}
            <View style={pairedRepo ? s.pair : s.stack}>
              <View style={s.field}>
                <Text style={s.label}>{tr('hubStorage.repoTypeLabel')}</Text>
                <View style={s.segment}>
                  {REPO_TYPES.map(rt => <Pressable key={rt} accessibilityRole="radio" accessibilityState={{ checked: form.repoType === rt }} aria-checked={form.repoType === rt}
                    testID={'hub-storage-repotype-' + rt} disabled={!!busy} onPress={() => change({ repoType: rt })}
                    style={[s.option, form.repoType === rt && s.optionOn]}>
                    <Text style={[s.label, form.repoType === rt && s.linkText]}>{tr(rt === 'dataset' ? 'hubStorage.repoTypeDataset' : 'hubStorage.repoTypeModel')}</Text>
                  </Pressable>)}
                </View>
              </View>
              {field('hub-storage-revision', 'revision', tr('hubStorage.revisionLabel'), 'master')}
            </View>
            {field('hub-storage-api-token', 'apiToken', tr('hubStorage.tokenLabel'), tr('hubStorage.tokenPlaceholderNew'), true, {
              hint: tr('hubStorage.tokenGuide'),
              hintTestID: 'hub-storage-ms-token-guide',
              linkLabel: tr('hubStorage.getTokenLink'),
              linkUrl: MODELSCOPE_ACCESS_TOKEN_URL,
              linkTestID: 'hub-storage-ms-token-link',
            })}
          </> : <>
            <View style={pair}>
              {field('hub-storage-bucket', 'bucket', tr('hubStorage.bucketLabel'), tr('hubStorage.bucketPlaceholder'))}
              {field('hub-storage-region', 'region', tr('hubStorage.regionLabel'), tr(oss ? 'hubStorage.regionPlaceholderOss' : 'hubStorage.regionPlaceholderS3'))}
            </View>
            <View style={pair}>
              {field('hub-storage-ak', 'accessKeyId', tr('hubStorage.akLabel'), tr('hubStorage.akPlaceholder'), true)}
              {field('hub-storage-sk', 'accessKeySecret', tr('hubStorage.skLabel'), tr('hubStorage.skPlaceholderNew'), true)}
            </View>
          </>}
          <Pressable testID="hub-storage-advanced-toggle" accessibilityRole="button" accessibilityState={{ expanded: advanced }} aria-expanded={advanced}
            onPress={() => { setAdvanced(!advanced); setConfirm(false); }} style={s.link}>
            <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
            <Text style={[s.label, s.grow]}>{tr('hubStorage.advanced')}</Text>
            <Text style={s.hint}>{form.maxFileMb || '100'} MB</Text>
          </Pressable>
          {advanced && <View style={s.form} testID="hub-storage-advanced">
            <View style={pair}>
              {field('hub-storage-prefix', 'prefix', tr('hubStorage.prefixLabel'), 'anet-files')}
              {field('hub-storage-max-mb', 'maxFileMb', tr('hubStorage.maxSizeLabel'), '100')}
            </View>
            {field('hub-storage-endpoint', 'endpoint', tr('hubStorage.endpointLabel'), tr(ms ? 'hubStorage.endpointPlaceholderMs' : 'hubStorage.defaultEndpoint'))}
            <Text style={s.hint} testID="hub-storage-advanced-note">{tr('hubStorage.advancedNote')}</Text>
            {hub.configured && !managed && <View style={s.line}>
              {confirm && <Pressable accessibilityRole="button" onPress={() => setConfirm(false)} style={s.link}>
                <Text style={s.label}>{tr('hubStorage.cancel')}</Text>
              </Pressable>}
              <Pressable accessibilityRole="button" disabled={!!busy} testID="hub-storage-clear" style={s.link}
                onPress={() => confirm ? void run('clear') : setConfirm(true)}>
                <Text style={[s.label, { color: colors.failed }]}>{confirm ? tr('hubStorage.confirm', { action: clearLabel }) : clearLabel}</Text>
              </Pressable>
            </View>}
          </View>}
        </View>}
      </View>
    </DialogFrame>
  );
}

function makeStyles() {
  const row = { flexDirection: 'row', alignItems: 'center', gap: spacing.sm } as const;
  const border = { borderWidth: 1, borderColor: colors.border, borderRadius: radius.control };
  return StyleSheet.create({
    line: row,
    grow: { flex: 1, minWidth: 0, gap: 3 },
    nav: { ...row, gap: spacing.md, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.item },
    navText: { color: colors.textSecondary, fontSize: 13, fontWeight: '500' },
    entry: { ...row, ...border, padding: spacing.md, backgroundColor: colors.card, marginBottom: spacing.md },
    inset: { marginHorizontal: spacing.lg, marginTop: spacing.md, marginBottom: 0, borderRadius: radius.surface },
    navMark: { width: 24, alignItems: 'center', marginRight: 9 },
    mark: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tonalBg, borderRadius: radius.control },
    badge: { ...row, gap: 5, paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.pill },
    title: { color: colors.text, fontSize: 15, fontWeight: '600' },
    body: { paddingHorizontal: 20, paddingTop: spacing.lg, paddingBottom: spacing.sm, gap: spacing.lg },
    form: { gap: 14 },
    hint: { color: colors.textSecondary, fontSize: 12, lineHeight: 18 },
    label: { color: colors.text, fontSize: 13, lineHeight: 18, fontWeight: '500' },
    labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs },
    guideLink: { paddingVertical: 2 },
    guideLinkText: { color: colors.accent, fontSize: 12, lineHeight: 18, fontWeight: '600' },
    pair: { flexDirection: 'row', gap: 14 },
    stack: { flexDirection: 'column', gap: 14 },
    field: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 6 },
    revision: { flexGrow: 0, width: '41%' },
    input: { ...border, color: colors.text, fontSize: 14, backgroundColor: colors.inputBg, minHeight: 44, width: '100%', paddingHorizontal: spacing.md },
    provider: { ...border, flex: 1, gap: 5, minWidth: 0, paddingVertical: spacing.md, alignItems: 'center' },
    check: { position: 'absolute', top: 6, right: 6 },
    selected: { borderColor: colors.accent, backgroundColor: mixHex(colors.card, colors.accent, 0.06) },
    segment: { ...row, backgroundColor: colors.inputBg, padding: 3, borderRadius: radius.control, gap: 3 },
    option: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: radius.item },
    optionOn: { backgroundColor: colors.card },
    link: { ...row, minHeight: 44 },
    linkText: { color: colors.accent, fontSize: 13, fontWeight: '600' },
    action: { ...buttonStyle('secondary'), flex: 1, minHeight: 44, paddingHorizontal: 4 },
    primary: { backgroundColor: colors.accent },
    pressed: { opacity: 0.7 },
    dim: { opacity: 0.5 },
  });
}

let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
