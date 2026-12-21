import { useStudioPalette, useStudioStyles } from './studio-appearance';
import type { StudioPalette } from './studio-palette';
import { useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';
import { withBasePadding } from './modal-safe-area';
import { useModalSafePadding } from './safe-area-runtime';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { radius, weight } from './theme';
import { useTranslation } from './i18n-react';
import type { ObservedExecution } from './execution-counts';
import './i18n-execution-counts';
import './i18n-studio';

export function StudioExecutionCount({ value, team, onNode }: {
  value: ObservedExecution; team: string | null; onNode: (id: string) => void;
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const s = useStudioStyles(makeStyles);
  const { t } = useTranslation();
  const safe = useModalSafePadding('overlay');
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const scope = [team || (!value.restricted && t('studio.orgAll')), value.restricted && t('executionCounts.visible')]
    .filter(Boolean).join(' · ');
  const metrics = [
    { label: t('executionCounts.active'), n: value.executing, color: W.success },
    { label: t('executionCounts.queued'), n: value.queued, color: W.attention },
    { label: t('executionCounts.waiting'), n: value.waiting, color: W.label },
  ];
  const fmt = (n: number) => (value.partial ? '≥' : '') + n;
  const label = metrics[0].label + ' ' + fmt(value.executing);
  const nodes = open ? value.nodes.filter(row => row.executing > 0)
    .sort((a, b) => b.executing - a.executing || a.alias.localeCompare(b.alias)) : [];

  return <>
    <Pressable testID="studio-executing-count" accessibilityRole="button" hitSlop={5}
      accessibilityLabel={scope + ' · ' + label} onPress={() => setOpen(true)}
      style={({ pressed }) => [s.row, s.button, pressed && { backgroundColor: W.activeBg }]}>
      <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: value.executing ? W.success : W.secondary }} />
      <Text numberOfLines={1} style={[s.caption, s.tabular, { color: P.text }]}>{label}</Text>
      <Ionicons name="chevron-down" size={12} color={W.secondary} />
    </Pressable>
    {open && <Modal transparent animationType="fade" visible onRequestClose={close}>
      <View style={[s.center, withBasePadding(safe, 16)]}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
        <View testID="studio-executing-detail" style={s.dialog} accessibilityViewIsModal>
          <View style={s.row}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={s.title} accessibilityRole="header">{t('executionCounts.title')}</Text>
              <Text style={s.caption} numberOfLines={1}>{scope}</Text>
            </View>
            <Pressable testID="studio-count-close" style={s.close} accessibilityRole="button"
              accessibilityLabel={t('executionCounts.close')} onPress={close}>
              <Ionicons name="close" size={20} color={W.label} />
            </Pressable>
          </View>
          <View style={[s.row, s.summary]}>
            {metrics.map(item => <View key={item.label} style={{ flex: 1, gap: 3 }}>
              <Text style={[s.title, s.tabular, { fontSize: 23, color: item.color }]}>{fmt(item.n)}</Text>
              <Text style={s.caption}>{item.label}</Text>
            </View>)}
          </View>
          <Text style={[s.caption, { color: W.label }]}>{t('studio.executingPeople')}</Text>
          <FlatList data={nodes} keyExtractor={row => JSON.stringify([row.alias, row.node_id])}
            style={{ flexGrow: 0, flexShrink: 1 }} initialNumToRender={10}
            ListEmptyComponent={<Text style={s.caption}>{t('executionCounts.none')}</Text>}
            renderItem={({ item }) => {
              const id = item.node_id;
              return <Pressable disabled={!id} accessibilityRole={id ? 'button' : 'text'}
                onPress={() => { if (id) { close(); onNode(id); } }}
                style={({ pressed }) => [s.row, s.member, pressed && { backgroundColor: W.activeBg }]}>
                <Text style={{ flex: 1, fontSize: 14, color: P.text }} numberOfLines={1}>{item.alias}</Text>
                <View style={s.track}>
                  <View style={{ height: 4, backgroundColor: W.success, width: `${100 * item.executing / nodes[0].executing}%` }} />
                </View>
                <Text style={[s.caption, s.tabular, { color: P.text, minWidth: 30, textAlign: 'right' }]}>{fmt(item.executing)}</Text>
                {id && <Ionicons name="chevron-forward" size={14} color={W.secondary} />}
              </Pressable>;
            }} />
          <Text style={s.caption}>{[value.partial && t('executionCounts.partial'), t('executionCounts.range')].filter(Boolean).join(' ')}</Text>
        </View>
      </View>
    </Modal>}
  </>;
}

function makeStyles(P: StudioPalette) {
  const W = P.workspace;
  return StyleSheet.create({
    button: { height: 29, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: P.cardElevatedBg,
      borderColor: W.line, borderWidth: 1 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(3,7,14,0.64)' },
    dialog: { width: '100%', maxWidth: 432, maxHeight: '84%', padding: 18, gap: 14, borderRadius: radius.surface,
      backgroundColor: P.cardBg, borderColor: W.line, borderWidth: 1 },
    title: { fontSize: 18, color: P.text, fontWeight: weight.strong },
    caption: { fontSize: 12, lineHeight: 17, color: W.secondary },
    tabular: { fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
    close: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    summary: { paddingHorizontal: 12, paddingVertical: 14, borderRadius: radius.control, backgroundColor: P.panelBg },
    member: { minHeight: 46, borderBottomColor: W.line, borderBottomWidth: StyleSheet.hairlineWidth },
    track: { width: '23%', backgroundColor: W.line, borderRadius: radius.pill, overflow: 'hidden' },
  });
}
