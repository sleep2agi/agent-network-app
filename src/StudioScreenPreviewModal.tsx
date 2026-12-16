// The active screen follows its own live updates until the user switches tabs.
import { createElement, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import DialogFrame from './DialogFrame';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import { buildSafeScreenPageUrl } from './studio-hud-board-model';
import type { StudioExternalAdapterStatus, StudioExternalPageRef } from './studio-model';
import { STUDIO_PALETTE } from './studio-palette';
import { radius, spacing } from './theme';
import { Text } from './ui-text';

const P = STUDIO_PALETTE;
const framePalette = {
  card: P.panelBg, floatingBg: P.panelBg, text: P.textBright, textMuted: P.textMuted,
  textSecondary: P.textSecondary, accent: P.cyan, border: P.border,
};

export interface StudioScreenPreviewModalProps {
  visible: boolean;
  baseUrl?: string;
  pages: readonly StudioExternalPageRef[];
  initialPageId?: string | null;
  status?: StudioExternalAdapterStatus;
  onRetry?: () => void;
  onClose: () => void;
}

export default function StudioScreenPreviewModal({
  visible,
  baseUrl,
  pages,
  initialPageId,
  status,
  onRetry,
  onClose,
}: StudioScreenPreviewModalProps) {
  const { t } = useTranslation();
  const { height: winHeight } = useWindowDimensions();

  const [activePageId, setActivePageId] = useState<string>(() => initialPageId ?? pages[0]?.id ?? '');
  const [frameState, setFrameState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    // A background poll creates a new pages array. Keep the user's screen.
    if (visible) setActivePageId(initialPageId ?? '');
  }, [visible, initialPageId]);

  const activePage = useMemo(
    () => pages.find(p => p.id === activePageId) ?? pages[0] ?? null,
    [pages, activePageId],
  );

  const safeUrl = useMemo(
    () => buildSafeScreenPageUrl(baseUrl, activePage, activePage?.latestCommit ?? null),
    [baseUrl, activePage],
  );

  // Automatically follow live screen updates whenever safeUrl or live timestamp changes.
  const liveSyncKey = `${safeUrl ?? ''}#${activePage?.updatedAt ?? ''}#${reloadNonce}`;
  useEffect(() => {
    if (!visible) return;
    setFrameState(safeUrl ? 'loading' : 'error');
  }, [visible, liveSyncKey, safeUrl]);

  if (!visible) return null;

  const modalHeight = Math.min(800, Math.round(winHeight * 0.89));
  const unavailableLabel = status === 'unauthorized' ? 'studio.hudScreenUnauthorized'
    : status === 'offline' ? 'studio.hudScreenOffline'
      : status === 'empty' ? 'studio.hudScreenEmpty' : 'studio.previewUnavailable';

  return (
    <DialogFrame
      testID="studio-screen-preview-modal"
      title={t('studio.previewModalTitle')}
      palette={framePalette}
      sectioned
      trapFocus
      closeLabel={t('studio.previewModalClose')}
      onClose={onClose}
      scroll={false}
      maxWidth={1080}
      height={modalHeight}
    >
      <View
        style={{
          flex: 1,
          gap: spacing.sm,
          minHeight: 0,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
        }}
      >
        {pages.length > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flex: 1, minWidth: 0 }}
              contentContainerStyle={{ gap: 6 }}
            >
              {pages.map(page => {
                const active = activePage?.id === page.id;
                return (
                  <Pressable
                    key={page.id}
                    testID={`studio-preview-page-${page.id}`}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => setActivePageId(page.id)}
                    style={({ pressed }) => ({
                      paddingHorizontal: 11,
                      paddingVertical: 8,
                      borderRadius: radius.item,
                      backgroundColor: active ? P.cardHoverBg : pressed ? P.cyanSoft : 'transparent',
                    })}
                  >
                    <Text style={{ color: active ? P.textBright : P.textSecondary, fontSize: 13, fontWeight: '600' }}>
                      {page.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {safeUrl && frameState === 'loaded' && (
              <View testID="studio-preview-live-badge" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
                <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t('studio.previewLiveBadge')}</Text>
              </View>
            )}
          </View>
        )}

        {/* Sandboxed live output stage with explicit loading / error / empty states */}
        <View
          testID="studio-preview-stage"
          style={{
            flex: 1,
            minHeight: 0,
            borderRadius: radius.item,
            borderWidth: 1,
            borderColor: P.borderBright,
            backgroundColor: P.shellBg,
            overflow: 'hidden',
            position: 'relative',
          }}
        >
          {Platform.OS === 'web' && safeUrl && frameState !== 'error' ? (
            createElement('iframe', {
              key: liveSyncKey,
              src: safeUrl,
              title: activePage?.name || 'Studio Live Output Preview',
              sandbox: 'allow-scripts allow-forms',
              referrerPolicy: 'no-referrer',
              onLoad: () => setFrameState('loaded'),
              onError: () => setFrameState('error'),
              style: {
                width: '100%',
                height: '100%',
                border: 'none',
                backgroundColor: P.shellBg,
              },
            })
          ) : null}

          {status === 'loading' || (Platform.OS === 'web' && safeUrl && frameState === 'loading') ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: P.hubCellBg,
                gap: 8,
              }}
            >
              <ActivityIndicator size="small" color={P.cyan} />
              <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t('studio.previewLoading')}</Text>
            </View>
          ) : null}

          {status !== 'loading' && (!safeUrl || Platform.OS !== 'web' || frameState === 'error') ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.sm }}>
              <Ionicons name={frameState === 'error' && safeUrl ? 'alert-circle-outline' : 'desktop-outline'} size={28} color={P.amber} />
              <Text style={{ color: P.textSecondary, fontSize: 12, textAlign: 'center' }}>
                {frameState === 'error' && safeUrl ? t('studio.previewLoadError') : t(unavailableLabel)}
              </Text>
              {(safeUrl || onRetry) && Platform.OS === 'web' ? (
                <Pressable
                  testID="studio-preview-retry-btn"
                  accessibilityRole="button"
                  onPress={() => safeUrl ? setReloadNonce(n => n + 1) : onRetry?.()}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 5,
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: P.cyanBorder,
                    backgroundColor: P.cyanSoft,
                  }}
                >
                  <Text style={{ color: P.cyan, fontSize: 12, fontWeight: '600' }}>{t('studio.hudScreenRetry')}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
    </DialogFrame>
  );
}
