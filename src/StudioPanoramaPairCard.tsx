// #6414 (parent #6412, Hub #6417) — Lightweight right-hand A<->B pair detail & read-only
// permission verdict card docked over the Studio Panorama canvas.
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
import { PANORAMA_PALETTE } from './studio-panorama-model';
import { radius } from './theme';
import { Text } from './ui-text';

const C = PANORAMA_PALETTE;

export interface StudioPanoramaPairCardProps {
  summary: PanoramaPairSummary;
  permissionState: PanoramaPermissionUiState;
  onSwap: () => void;
  onClose: () => void;
}

function verdictTone(verdict: StudioDispatchVerdict) {
  if (verdict.status === 'allowed') {
    return { fg: C.starWorking, bg: 'rgba(44, 227, 155, 0.14)', border: 'rgba(44, 227, 155, 0.36)' };
  }
  if (verdict.status === 'restricted') {
    return { fg: C.starFault, bg: 'rgba(244, 94, 124, 0.16)', border: 'rgba(244, 94, 124, 0.42)' };
  }
  return { fg: C.textSecondary, bg: 'rgba(138, 166, 206, 0.12)', border: 'rgba(138, 166, 206, 0.32)' };
}

const StudioPanoramaPairCard = memo(function StudioPanoramaPairCard({
  summary,
  permissionState,
  onSwap,
  onClose,
}: StudioPanoramaPairCardProps) {
  const { t } = useTranslation();
  const { nodeA, nodeB } = summary;

  const renderVerdictRow = (testID: string, fromName: string, toName: string, verdict: StudioDispatchVerdict) => {
    const tone = verdictTone(verdict);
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
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 11.5, color: C.textPrimary, fontWeight: '500' }}>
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
        backgroundColor: 'rgba(7, 20, 48, 0.94)',
        borderWidth: 1,
        borderColor: C.pillActiveBorder,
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
          borderBottomColor: C.barBorder,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text testID="panorama-pair-title" numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: C.textPrimary }}>
            {`${nodeA.displayName} ⇄ ${nodeB.displayName}`}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 10.5, color: C.textMuted, marginTop: 2 }}>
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
            backgroundColor: pressed ? C.pillActiveBg : 'rgba(46, 118, 230, 0.18)',
            borderWidth: 1,
            borderColor: C.pillActiveBorder,
          })}
        >
          <Text style={{ fontSize: 11, fontWeight: '600', color: C.starFocusRing }}>{t('studio.pairSwap')}</Text>
        </Pressable>
        <Pressable
          testID="panorama-pair-close"
          accessibilityRole="button"
          accessibilityLabel={t('studio.pairClose')}
          onPress={onClose}
          style={{ padding: 4 }}
        >
          <Ionicons name="close" size={16} color={C.textSecondary} />
        </Pressable>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, gap: 12 }}>
        {/* Section 1: Read-only Dispatch Permission Verdict (strictly decoupled from history) */}
        <View testID="panorama-pair-permissions" style={{ gap: 6 }}>
          <Text style={{ fontSize: 11, fontWeight: '600', color: C.textSecondary }}>{t('studio.pairPermSection')}</Text>
          {permissionState.phase === 'loading' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
              <ActivityIndicator size="small" color={C.starFocusRing} />
              <Text style={{ fontSize: 11.5, color: C.textSecondary }}>{t('studio.pairPermLoading')}</Text>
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
                backgroundColor: 'rgba(138, 166, 206, 0.12)',
                borderWidth: 1,
                borderColor: 'rgba(138, 166, 206, 0.28)',
              }}
            >
              <Text style={{ fontSize: 11.5, fontWeight: '500', color: C.textSecondary }}>
                {permissionState.phase === 'ready' && permissionState.outcome.kind === 'inaccessible'
                  ? t('studio.pairPermInaccessible')
                  : permissionState.phase === 'ready' && permissionState.outcome.kind === 'error'
                    ? t('studio.pairPermError')
                    : t('studio.pairPermUnsupported')}
              </Text>
            </View>
          )}
          <Text style={{ fontSize: 10, color: C.textMuted }}>{t('studio.pairPermNote')}</Text>
        </View>

        {/* Section 2: Historical Collaboration Events ("发生过什么") */}
        <View testID="panorama-pair-events" style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 11, fontWeight: '600', color: C.textSecondary }}>{t('studio.pairEventsSection')}</Text>
            <Text style={{ fontSize: 10.5, color: C.textMuted }}>
              {`→ ${summary.forwardCount} · ← ${summary.reverseCount}`}
            </Text>
          </View>
          {summary.events.length === 0 ? (
            <Text style={{ fontSize: 11.5, color: C.textMuted }}>{t('studio.pairEventsEmpty')}</Text>
          ) : (
            summary.events.map(ev => (
              <View
                key={ev.id}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 7,
                  borderRadius: radius.item,
                  backgroundColor: 'rgba(13, 35, 76, 0.56)',
                  borderWidth: 1,
                  borderColor: C.barBorder,
                  gap: 3,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text numberOfLines={1} style={{ flex: 1, fontSize: 11, fontWeight: '600', color: ev.direction === 'forward' ? C.flowDispatch : C.flowDelivery }}>
                    {ev.direction === 'forward' ? `${nodeA.displayName} → ${nodeB.displayName}` : `${nodeB.displayName} → ${nodeA.displayName}`}
                  </Text>
                  <Text style={{ fontSize: 10, color: C.textMuted }}>{ev.status}</Text>
                </View>
                {ev.preview ? (
                  <Text numberOfLines={2} style={{ fontSize: 11, color: C.textPrimary }}>{ev.preview}</Text>
                ) : null}
              </View>
            ))
          )}
        </View>

        {/* Section 3: Related Files & Deliverables */}
        <View testID="panorama-pair-files" style={{ gap: 6 }}>
          <Text style={{ fontSize: 11, fontWeight: '600', color: C.textSecondary }}>{t('studio.pairFilesSection')}</Text>
          {summary.files.length === 0 ? (
            <Text style={{ fontSize: 11.5, color: C.textMuted }}>{t('studio.pairFilesEmpty')}</Text>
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
                <Ionicons name="document-text-outline" size={13} color={C.flowDelivery} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 11, color: C.textPrimary }}>{f.label}</Text>
                <Text style={{ fontSize: 10, color: C.flowDelivery }}>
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
