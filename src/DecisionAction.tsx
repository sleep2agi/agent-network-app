import { useChatTheme } from './chat-theme';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { HubConfig } from './api';
import { Text } from './ui-text';
import { radius } from './theme';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { Hint, PluginButton, PluginInput, PluginSheet, failureText } from './DecisionPluginPanel';
import { currentDecisions, type Scene, type Candidate, type Recommendation, type Active } from './decision-plugin';
import { requestAdvice } from './decision-plugin-api';

type Props = {
  cfg: HubConfig; active: Active; scene: Scene; text: string; evidence?: string;
  groupId?: string; projectId?: string | null; exclude?: string;
  verifyCandidate?: (id: string) => Promise<boolean>;
  useCandidate?: (candidate: Candidate) => void;
};

export default function DecisionAction(props: Props) {
  const { colors } = useChatTheme();
  const { t } = useTranslation();
  const [open, show] = useState(false);
  if (!props.active.features[props.scene] || (!props.text.trim() && props.scene !== 'review')) return null;
  return <>
    <Pressable accessibilityRole="button" testID={'decision-open-' + props.scene} onPress={() => show(true)}
      style={({ pressed }) => ({ alignSelf: 'flex-start', flexDirection: 'row', gap: 5, alignItems: 'center',
        paddingHorizontal: 9, paddingVertical: 7, marginTop: 4, backgroundColor: colors.tonalBg, borderRadius: radius.item, opacity: pressed ? 0.7 : 1 })}>
      <Ionicons name="sparkles-outline" size={14} color={colors.accent} />
      <Text style={{ color: colors.accent, fontWeight: '500', fontSize: 13 }}>{t('dec.' + props.scene)}</Text>
    </Pressable>
    {open ? <Suggestion key={props.active.revision} {...props} close={() => show(false)} /> : null}
  </>;
}

function Suggestion({ cfg, active, scene, text, evidence, exclude, projectId, groupId, close, verifyCandidate, useCandidate }: Props & { close: () => void }) {
  const { colors } = useChatTheme();
  const { t } = useTranslation();
  const [excerpt, setExcerpt] = useState(text.slice(0, 1200));
  const [proof, setProof] = useState(evidence?.slice(0, 1200) ?? '');
  const [result, setResult] = useState<Recommendation | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, report] = useState('');
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const remote = active.engine !== 'local';
  const review = scene === 'review';
  const changed = () => { setResult(null); report(''); setCopied(false); };
  useEffect(() => () => controller.current?.abort(), []);
  const ask = async () => {
    if (controller.current || currentDecisions(cfg) !== active) return;
    const ctrl = new AbortController();
    controller.current = ctrl;
    setBusy(true); changed();
    try {
      const res = await requestAdvice(cfg, active, scene, {
        text: excerpt.trim(), evidence: review ? proof.trim() : undefined, group_id: groupId, project_id: projectId, exclude,
      }, ctrl.signal);
      if (!ctrl.signal.aborted) setResult(res);
    } catch (e) {
      if (!ctrl.signal.aborted) report(failureText(e));
    } finally {
      if (!ctrl.signal.aborted) setBusy(false);
      controller.current = null;
    }
  };
  const apply = async () => {
    if (!result?.candidate || currentDecisions(cfg) !== active || controller.current) return;
    const ctrl = new AbortController();
    controller.current = ctrl;
    setBusy(true);
    try {
      if (verifyCandidate && !await verifyCandidate(result.candidate.id)) throw Error('not_available');
      if (ctrl.signal.aborted || currentDecisions(cfg) !== active) return;
      if (useCandidate) { useCandidate(result.candidate); close(); return; }
      await Clipboard.setStringAsync(result.candidate.label);
      if (!ctrl.signal.aborted) setCopied(true);
    } catch (err) {
      if (!ctrl.signal.aborted) report(failureText(err));
    } finally {
      controller.current = null;
      if (!ctrl.signal.aborted) setBusy(false);
    }
  };
  const pick = result?.candidate;
  const long = text.length > 1200 || (evidence?.length ?? 0) > 1200;
  const footer = <>
    {error ? <Hint error>{error}</Hint> : null}
    {review && result ? <View style={{ flexDirection: 'row', gap: 10 }}>
      {pick ? <View style={{ flex: 1 }}>
        <PluginButton id="decision-use" kind="secondary" disabled={busy} label={t(copied ? 'dec.copied' : 'dec.copy')} action={() => void apply()} />
      </View> : null}
      <View style={{ flex: 1 }}>
        <PluginButton id="decision-back-to-chat" label={t('dec.backToChat')} action={close} />
      </View>
    </View> : pick ? <PluginButton id="decision-use" disabled={busy}
      label={t(scene === 'assignment' ? 'dec.adopt' : scene === 'skill' ? 'dec.insert' : copied ? 'dec.copied' : 'dec.copy')} action={() => void apply()} />
      : <PluginButton id="decision-ask" label={busy ? '…' : remote ? t('dec.external', { provider: t('dec.' + active.engine) }) : t('dec.suggest')}
          disabled={busy || !excerpt.trim() || (review && !proof.trim())} action={() => void ask()} />}
  </>;
  return <PluginSheet title={t('dec.' + scene)} close={close} footer={footer} revealEnd={!!result}>
    <Hint>{t(long ? 'dec.trim' : 'dec.preview')}</Hint>
    <PluginInput id="decision-excerpt" multiline label={t(review ? 'dec.criteria' : 'dec.input')} value={excerpt}
      disabled={busy} change={v => { changed(); setExcerpt(v); }} />
    {review ? <PluginInput id="decision-evidence" multiline label={t('dec.evidence')} value={proof}
      disabled={busy} change={v => { changed(); setProof(v); }} /> : null}
    {review && result ? null : <Hint>{remote ? t('dec.remote') : t('dec.local.note')}</Hint>}
    {result ? <View testID="decision-result" accessibilityLiveRegion="polite" style={{ backgroundColor: colors.subtleFill, padding: 14, gap: 9, borderRadius: radius.surface }}>
      {review ? <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Ionicons name="document-text-outline" size={16} color={colors.accent} />
          <Text style={{ fontSize: 13, color: colors.accent, fontWeight: '600', flexShrink: 1 }}>
            {t('dec.reviewResult', { engine: t('dec.' + active.engine) })}
          </Text>
        </View>
        <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text, lineHeight: 22 }}>
          {t(remote ? 'dec.' + result.verdict : result.verdict === 'missing' ? 'dec.localMissing' : 'dec.localUnclear')}
        </Text>
      </> : null}
      {pick ? <>
        {review ? <Hint>{t('dec.reviewer')}</Hint> : null}
        <Text selectable style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>{pick.label}</Text>
        {pick.detail ? <Hint>{pick.detail}</Hint> : null}
        {result.count === 1 ? <Hint>{t('dec.sole')}</Hint> : null}
        {scene === 'group' ? <Hint>{t('dec.notSent')}</Hint> : null}
      </> : review ? <Hint>{t('dec.noReviewer')}</Hint> : <Hint>{t(scene === 'skill' ? 'dec.noSkill' : result.count ? 'dec.uncertain' : remote ? 'dec.noTag' : 'dec.empty')}</Hint>}
    </View> : null}
  </PluginSheet>;
}
