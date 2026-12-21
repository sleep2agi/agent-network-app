// #6414 (parent #6412, Hub #6417) — Lightweight right-hand A<->B pair detail & read-only
// permission verdict card docked over the Studio Panorama canvas.
import { useStudioPalette } from './studio-appearance';
import type { StudioPalette } from './studio-palette';
import { memo } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import {
  permissionReasonI18nKey,
  type PanoramaPairSummary,
  type PanoramaPermissionUiState,
  type StudioDispatchVerdict,
} from './studio-panorama-interaction';
import { radius } from './theme';
import { Text } from './ui-text';


export interface StudioPanoramaPairCardProps {
  summary: PanoramaPairSummary;
  permissionState: PanoramaPermissionUiState;
  onSwap: () => void;
  onClose: () => void;
}

function verdictTone(verdict: StudioDispatchVerdict, P: StudioPalette) {
  if (verdict.status === 'allowed') {
    return { fg: P.emerald, bg: P.emeraldSoft, border: P.emeraldBorder };
  }
  if (verdict.status === 'restricted') {
    return { fg: P.rose, bg: P.roseSoft, border: P.roseBorder };
  }
  return { fg: P.textSecondary, bg: P.insetBg, border: P.borderBright };
}

const StudioPanoramaPairCard = memo(function StudioPanoramaPairCard({
  summary,
  permissionState,
  onSwap,
  onClose,
}: StudioPanoramaPairCardProps) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const { nodeA, nodeB } = summary;

  const renderVerdictRow = (testID: string, fromName: string, toName: string, verdict: StudioDispatchVerdict) => {
    const tone = verdictTone(verdict, P);
    return (
      <View
        testID={testID}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingHorizontal: 9,
          paddingVertical: 6,
          borderRadius: radius.item,
          backgroundColor: tone.bg,
          borderWidth: 1,
          borderColor: tone.border,
        }}
      >
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 11.5, color: P.textBright, fontWeight: '500' }}>
          {`${fromName} → ${toName}`}
        </Text>
        <Text style={{ fontSize: 11, color: tone.fg, fontWeight: '600' }}>
          {t(permissionReasonI18nKey(verdict))}
        </Text>
      </View>
    );
  };

  return (
    <View
      testID="panorama-pair-card"
      style={{
        position: 'absolute',
        top: 56,
        right: 16,
        bottom: 16,
        width: 312,
        maxWidth: '88%',
        borderRadius: radius.control,
        backgroundColor: P.calloutCardBg,
        borderWidth: 1,
        borderColor: P.cyanBorder,
        overflow: 'hidden',
      }}
    >
      {/* Header: A <-> B + Swap + Close */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: P.border,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text testID="panorama-pair-title" numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: P.textBright }}>
            {`${nodeA.displayName} ⇄ ${nodeB.displayName}`}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 10.5, color: P.textMuted, marginTop: 2 }}>
            {`${nodeA.teamName} · ${nodeB.teamName}`}
          </Text>
        </View>
        <Pressable
          testID="panorama-pair-swap"
          accessibilityRole="button"
          onPress={onSwap}
          style={({ pressed }) => ({
            paddingHorizontal: 8,
            height: 26,
            justifyContent: 'center',
            borderRadius: radius.pill,
            backgroundColor: pressed ? P.cyanSoft : P.blueSoft,
            borderWidth: 1,
            borderColor: P.cyanBorder,
          })}
        >
          <Text style={{ fontSize: 11, fontWeight: '600', color: P.cyan }}>{t('studio.pairSwap')}</Text>
        </Pressable>
        <Pressable
          testID="panorama-pair-close"
          accessibilityRole="button"
          accessibilityLabel={t('studio.pairClose')}
          onPress={onClose}
          style={{ padding: 4 }}
        >
          <Ionicons name="close" size={16} color={P.textSecondary} />
        </Pressable>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 12 }}>
        {/* Section 1: Read-only Dispatch Permission Verdict (strictly decoupled from history) */}
        <View testID="panorama-pair-permissions" style={{ gap: 6 }}>
          <Text style={{ fontSize: 11, fontWeight: '600', color: P.textSecondary }}>{t('studio.pairPermSection')}</Text>
          {permissionState.phase === 'loading' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
              <ActivityIndicator size="small" color={P.cyan} />
              <Text style={{ fontSize: 11.5, color: P.textSecondary }}>{t('studio.pairPermLoading')}</Text>
            </View>
          ) : permissionState.phase === 'ready' && permissionState.outcome.kind === 'ok' ? (
            <View style={{ gap: 6 }}>
              {renderVerdictRow('panorama-perm-forward', nodeA.displayName, nodeB.displayName, permissionState.outcome.forward)}
              {renderVerdictRow('panorama-perm-reverse', nodeB.displayName, nodeA.displayName, permissionState.outcome.reverse)}
            </View>
          ) : (
            <View
              testID="panorama-perm-fallback"
              style={{
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: radius.item,
                backgroundColor: P.insetBg,
                borderWidth: 1,
                borderColor: P.border,
              }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: '500', color: P.textSecondary }}>
                {permissionState.phase === 'ready' && permissionState.outcome.kind === 'inaccessible'
                  ? t('studio.pairPermInaccessible')
                  : permissionState.phase === 'ready' && permissionState.outcome.kind === 'error'
                    ? t('studio.pairPermError')
                    : t('studio.pairPermUnsupported')}
              </Text>
            </View>
          )}
          <Text style={{ fontSize: 10, color: P.textMuted }}>{t('studio.pairPermNote')}</Text>
        </View>

        {/* Section 2: Historical Collaboration Events ("发生过什么") */}
        <View testID="panorama-pair-events" style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 11, fontWeight: '600', color: P.textSecondary }}>{t('studio.pairEventsSection')}</Text>
            <Text style={{ fontSize: 10.5, color: P.textMuted }}>
              {`→ ${summary.forwardCount} · ← ${summary.reverseCount}`}
            </Text>
          </View>
          {summary.events.length === 0 ? (
            <Text style={{ fontSize: 11.5, color: P.textMuted }}>{t('studio.pairEventsEmpty')}</Text>
          ) : (
            summary.events.map(ev => (
              <View
                key={ev.id}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 7,
                  borderRadius: radius.item,
                  backgroundColor: P.insetBg,
                  borderWidth: 1,
                  borderColor: P.border,
                  gap: 3,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text numberOfLines={1} style={{ flex: 1, fontSize: 11, fontWeight: '600', color: ev.direction === 'forward' ? P.cyan : P.amber }}>
                    {ev.direction === 'forward' ? `${nodeA.displayName} → ${nodeB.displayName}` : `${nodeB.displayName} → ${nodeA.displayName}`}
                  </Text>
                  <Text style={{ fontSize: 10, color: P.textMuted }}>{ev.status}</Text>
                </View>
                {ev.preview ? (
                  <Text numberOfLines={2} style={{ fontSize: 11, color: P.textBright }}>{ev.preview}</Text>
                ) : null}
              </View>
            ))
          )}
        </View>

        {/* Section 3: Related Files & Deliverables */}
        <View testID="panorama-pair-files" style={{ gap: 6 }}>
          <Text style={{ fontSize: 11, fontWeight: '600', color: P.textSecondary }}>{t('studio.pairFilesSection')}</Text>
          {summary.files.length === 0 ? (
            <Text style={{ fontSize: 11.5, color: P.textMuted }}>{t('studio.pairFilesEmpty')}</Text>
          ) : (
            summary.files.map(f => (
              <View
                key={f.key}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: 9,
                  paddingVertical: 6,
                  borderRadius: radius.item,
                  backgroundColor: 'rgba(247, 198, 84, 0.10)',
                  borderWidth: 1,
                  borderColor: 'rgba(247, 198, 84, 0.30)',
                }}
              >
                <Ionicons name="document-text-outline" size={13} color={P.amber} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 11, color: P.textBright }}>{f.label}</Text>
                <Text style={{ fontSize: 10, color: P.amber }}>
                  {f.direction === 'forward' ? 'A→B' : 'B→A'}
                </Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </View>
  );
});

export default StudioPanoramaPairCard;
