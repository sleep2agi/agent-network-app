// #6331 + #6349 (parent #6289) — Pure Live Output Preview Modal for StudioScreen.
// Uses DialogFrame for bounded safe-area modal behavior.
// 100% pure real-time LIVE system:
//  - ONLY current live screen selector + LIVE badge + Close button (ZERO historical commit / revision picker!).
//  - Automatically follows real-time output updates from `/api/screen/now` & `/api/screen/pages`.
//  - Explicit loading / error + retry / empty states inside sandboxed iframe (`allow-scripts allow-forms`).
import { createElement, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import DialogFrame from './DialogFrame';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import { buildSafeScreenPageUrl } from './studio-hud-board-model';
import type { StudioExternalPageRef } from './studio-model';
import { STUDIO_PALETTE } from './studio-palette';
import { radius, spacing } from './theme';
import { Text } from './ui-text';

const P = STUDIO_PALETTE;

export interface StudioScreenPreviewModalProps {
  visible: boolean;
  baseUrl?: string;
  pages: readonly StudioExternalPageRef[];
  initialPageId?: string | null;
  onClose: () => void;
}

export default function StudioScreenPreviewModal({
  visible,
  baseUrl,
  pages,
  initialPageId,
  onClose,
}: StudioScreenPreviewModalProps) {
  const { t } = useTranslation();
  const { height: winHeight } = useWindowDimensions();

  const [activePageId, setActivePageId] = useState<string>(() => initialPageId ?? pages[0]?.id ?? '');
  const [frameState, setFrameState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!visible) return;
    const nextPage = pages.find(p => p.id === initialPageId) ?? pages[0] ?? null;
    setActivePageId(nextPage?.id ?? '');
  }, [visible, initialPageId, pages]);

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

  const modalHeight = Math.max(460, Math.min(760, Math.round(winHeight * 0.84)));

  return (
    <DialogFrame
      testID="studio-screen-preview-modal"
      title={t('studio.previewModalTitle')}
      subtitle={activePage ? `${activePage.name}${activePage.path ? ` · ${activePage.path}` : ''}` : undefined}
      closeLabel={t('studio.previewModalClose')}
      onClose={onClose}
      scroll={false}
      maxWidth={1080}
      height={modalHeight}
      footer={
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flex: 1, gap: spacing.sm }}>
          <Text style={{ color: P.textSecondary, fontSize: 11 }} numberOfLines={1}>
            {t('studio.previewLiveNote')}
          </Text>
          <Pressable
            testID="studio-preview-close-btn"
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => ({
              paddingHorizontal: spacing.md,
              paddingVertical: 6,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: P.borderBright,
              backgroundColor: pressed ? P.cardHoverBg : P.cardBg,
            })}
          >
            <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '500' }}>
              {t('studio.previewModalClose')}
            </Text>
          </Pressable>
        </View>
      }
    >
      <View
        style={{
          flex: 1,
          gap: spacing.sm,
          minHeight: 0,
          padding: 10,
          borderRadius: radius.item,
          backgroundColor: P.panelBg,
          borderWidth: 1,
          borderColor: P.border,
        }}
      >
        {/* Current live screen selector bar + LIVE status badge (ZERO historical commit picker) */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: 6 }}
          >
            {pages.map(page => {
              const active = activePage?.id === page.id;
              return (
                <Pressable
                  key={page.id}
                  testID={`studio-preview-page-${page.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setActivePageId(page.id)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 11,
                    paddingVertical: 5,
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: active ? P.cyan : P.border,
                    backgroundColor: active ? P.cyanSoft : pressed ? P.cardHoverBg : P.cardBg,
                  })}
                >
                  <Text style={{ color: active ? P.cyan : P.textSecondary, fontSize: 12, fontWeight: '500' }}>
                    {page.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View
            testID="studio-preview-live-badge"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: P.emeraldBorder,
              backgroundColor: P.emeraldSoft,
            }}
          >
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
            <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600' }}>
              {t('studio.previewLiveBadge')}
            </Text>
          </View>
        </View>

        {/* Sandboxed live output stage with explicit loading / error / empty states */}
        <View
          testID="studio-preview-stage"
          style={{
            flex: 1,
            minHeight: 280,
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

          {Platform.OS === 'web' && safeUrl && frameState === 'loading' ? (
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

          {!safeUrl || Platform.OS !== 'web' || frameState === 'error' ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.sm }}>
              <Ionicons name={frameState === 'error' && safeUrl ? 'alert-circle-outline' : 'desktop-outline'} size={28} color={P.amber} />
              <Text style={{ color: P.textSecondary, fontSize: 12, textAlign: 'center' }}>
                {frameState === 'error' && safeUrl ? t('studio.previewLoadError') : t('studio.previewUnavailable')}
              </Text>
              {safeUrl && Platform.OS === 'web' ? (
                <Pressable
                  testID="studio-preview-retry-btn"
                  accessibilityRole="button"
                  onPress={() => setReloadNonce(n => n + 1)}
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
