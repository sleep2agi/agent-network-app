// #6331 + #6349 (parent #6289) — Pure Live Output Preview Modal for StudioScreen.
// Uses DialogFrame for bounded safe-area modal behavior. Allows switching across all
// live screens from `/api/screen/pages` and their real git history `revisions[]` (commit
// strictly validated against `page.revisions`). Renders inside a sandboxed iframe on Web/Tauri.
// 100% pure live system: ZERO replay controls, ZERO demo notices, locked STUDIO_PALETTE surfaces.
import { createElement, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import DialogFrame from './DialogFrame';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import {
  buildSafeScreenPageUrl,
  resolveScreenPageRevision,
} from './studio-hud-board-model';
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
  initialCommit?: string | null;
  onClose: () => void;
}

export default function StudioScreenPreviewModal({
  visible,
  baseUrl,
  pages,
  initialPageId,
  initialCommit,
  onClose,
}: StudioScreenPreviewModalProps) {
  const { t } = useTranslation();
  const { height: winHeight } = useWindowDimensions();

  const [activePageId, setActivePageId] = useState<string>(() => initialPageId ?? pages[0]?.id ?? '');
  const [selectedCommit, setSelectedCommit] = useState<string | null>(() => initialCommit ?? null);

  useEffect(() => {
    if (!visible) return;
    const nextPage = pages.find(p => p.id === initialPageId) ?? pages[0] ?? null;
    setActivePageId(nextPage?.id ?? '');
    setSelectedCommit(resolveScreenPageRevision(nextPage, initialCommit));
  }, [visible, initialPageId, initialCommit, pages]);

  const activePage = useMemo(
    () => pages.find(p => p.id === activePageId) ?? pages[0] ?? null,
    [pages, activePageId],
  );

  const validCommit = useMemo(
    () => resolveScreenPageRevision(activePage, selectedCommit),
    [activePage, selectedCommit],
  );

  const safeUrl = useMemo(
    () => buildSafeScreenPageUrl(baseUrl, activePage, validCommit),
    [baseUrl, activePage, validCommit],
  );

  if (!visible) return null;

  const revisions = activePage?.revisions ?? [];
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
            {validCommit
              ? t('studio.previewSandboxNote', { commit: validCommit.slice(0, 10) })
              : t('studio.previewLiveBadge')}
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
        {/* Screen selector bar + live status badge */}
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
                  onPress={() => {
                    setActivePageId(page.id);
                    setSelectedCommit(resolveScreenPageRevision(page, null));
                  }}
                  style={({ pressed }) => ({
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: active ? P.cyan : P.border,
                    backgroundColor: active ? P.cyanSoft : pressed ? P.cardHoverBg : P.cardBg,
                  })}
                >
                  <Text style={{ color: active ? P.cyan : P.textSecondary, fontSize: 11, fontWeight: '500' }}>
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
              paddingHorizontal: 9,
              paddingVertical: 3,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: P.emeraldBorder,
              backgroundColor: P.emeraldSoft,
            }}
          >
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
            <Text style={{ color: P.emerald, fontSize: 10, fontWeight: '600' }}>
              {t('studio.previewLiveBadge')}
            </Text>
          </View>
        </View>

        {/* Strict git revision selector */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text style={{ color: P.textMuted, fontSize: 11, fontWeight: '500' }}>
            {t('studio.previewRevisionLabel')}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: 5 }}
          >
            {revisions.length === 0 ? (
              <Text style={{ color: P.textMuted, fontSize: 11 }}>{t('studio.previewNoRevisions')}</Text>
            ) : revisions.map((rev, idx) => {
              const active = validCommit === rev;
              return (
                <Pressable
                  key={rev}
                  testID={`studio-preview-rev-${rev}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedCommit(resolveScreenPageRevision(activePage, rev))}
                  style={({ pressed }) => ({
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: radius.mark,
                    borderWidth: 1,
                    borderColor: active ? P.amber : P.border,
                    backgroundColor: active ? P.amberSoft : pressed ? P.cardHoverBg : P.cardBg,
                  })}
                >
                  <Text style={{ color: active ? P.amber : P.textSecondary, fontSize: 10, fontWeight: '500' }}>
                    v{idx + 1} · {rev.slice(0, 8)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Sandboxed live output stage */}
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
          }}
        >
          {Platform.OS === 'web' && safeUrl ? (
            createElement('iframe', {
              src: safeUrl,
              title: activePage?.name || 'Studio Live Output Preview',
              sandbox: 'allow-scripts allow-forms',
              referrerPolicy: 'no-referrer',
              style: {
                width: '100%',
                height: '100%',
                border: 'none',
                backgroundColor: P.shellBg,
              },
            })
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.sm }}>
              <Ionicons name="desktop-outline" size={28} color={P.cyan} />
              <Text style={{ color: P.textSecondary, fontSize: 12, textAlign: 'center' }}>
                {t('studio.previewUnavailable')}
              </Text>
              {safeUrl ? (
                <Text style={{ color: P.textMuted, fontSize: 11, textAlign: 'center' }} numberOfLines={2}>
                  {safeUrl}
                </Text>
              ) : null}
            </View>
          )}
        </View>
      </View>
    </DialogFrame>
  );
}
