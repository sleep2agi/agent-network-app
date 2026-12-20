import { useState, type ReactNode } from 'react';
import { Platform, Pressable, View, useWindowDimensions } from 'react-native';
import { Ionicons } from './icons';
import { BrandMark } from './brand-mark';
import { useTranslation } from './i18n-react';
import { colors, mixHex, radius, themeMode } from './theme';
import { Text } from './ui-text';
import { layoutOs } from './safe-area-runtime';
import { elevated } from './elevation';
import { TourOverlay } from './DesktopTour';
import type { EntryPage } from './desktop-tour';

// Only the wide desktop layout renders this diagram. It illustrates the route
// of a message, without querying or displaying the user's actual connections.
function MessageRoute({ en }: { en: boolean }) {
  const { accent, card, textSecondary, text } = colors;
  const edge = mixHex(card, accent, 0.27);
  const wire = mixHex(card, accent, 0.58);
  return (
    <svg viewBox="0 0 340 180" width="100%" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <pattern id="entry-grid" width="14" height="14" patternUnits="userSpaceOnUse">
          <circle cx="7" cy="7" r=".85" fill={wire} opacity=".32" />
        </pattern>
      </defs>
      <rect width="340" height="155" fill="url(#entry-grid)" />
      <g fill="none" stroke={wire} strokeWidth="1.6" strokeLinecap="round">
        <path d="M70 76 H278 M201 76 C245 76 231 21 264 21 H278 M201 76 C245 76 231 131 264 131 H278" />
        <path d="M106 72 l4 4 -4 4 M249 72 l4 4 -4 4" />
      </g>
      <g fill={card} stroke={edge}>
        <rect x="14" y="48" width="56" height="56" rx="15" />
        {[21, 76, 131].map(y => <rect key={y} x="278" y={y - 20} width="40" height="40" rx="12" />)}
      </g>
      <g fill="none" stroke={text} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
        <path d="M27 82 V66 Q27 64 29 64 H50 Q52 64 52 66 V69 M24 83 H43 M34 83 H38" />
        <rect x="45" y="73" width="12" height="18" rx="2.5" /><path d="M50 88 H52" />
        <path d="M293 17 l-5 4 5 4 M303 17 l5 4 -5 4 M300 13 l-4 16" />
        <rect x="291" y="67" width="14" height="18" rx="2" />
        <path d="M295 72 h6 M295 76 h6 M295 80 h3" />
        <rect x="289" y="124" width="18" height="14" rx="3" /><path d="M296 128 l5 3 -5 3 Z" fill={text} />
      </g>
      <rect x="130" y="36" width="80" height="80" rx="24" stroke={edge} fill={card} />
      <rect x="136" y="42" width="68" height="68" rx="19" fill={accent} />
      <g stroke={colors.onAccent} strokeWidth="2.3" fill="none" strokeLinejoin="round" strokeLinecap="round">
        <path d="M151 68 l19 -10 19 10 -19 10 Z M151 76 l19 10 19 -10 M151 84 l19 10 19 -10" />
      </g>
      <g fill={textSecondary} fontSize="12" fontWeight="550" textAnchor="middle" fontFamily="system-ui, sans-serif">
        <text x="42" y="173">{en ? 'Your devices' : '手机 / 电脑'}</text>
        <text x="170" y="173">Hub</text>
        <text x="298" y="173">Agent</text>
      </g>
    </svg>
  );
}

export function useEntryLayout(simple: boolean) {
  const { width, height } = useWindowDimensions();
  const desktop = !simple && Platform.OS === 'web' && '__TAURI_INTERNALS__' in globalThis && !['ios', 'android'].includes(layoutOs());
  return { width, wide: desktop && width >= 820, tight: height < 720 || width < 520,
    guide: desktop && height >= 420 && width >= 340 };
}

export function AddressGuide({ wide, canGoBack }: { wide: boolean; canGoBack: boolean }) {
  const { language, t } = useTranslation();
  const en = language === 'en';
  const tips = [
    ['globe-outline', t('setup.teamTitle'), t('setup.teamAddress')],
    ['wifi-outline', t('setup.lanTitle'), t('setup.addressGuide')],
    ['laptop-outline', t('setup.noHubTitle'), canGoBack ? t('setup.localBack') : t('setup.noHub')],
  ] as const;
  return <View testID="login-address-examples" accessibilityLiveRegion="polite"
    style={[{ gap: wide ? 22 : 12 }, !wide && { backgroundColor: colors.subtleFill, padding: 12, borderRadius: radius.control }]}>
    {wide && <Text style={{ color: colors.text, fontSize: 20, fontWeight: '600' }}>{en ? 'Find the right address' : '找到你的 Hub 地址'}</Text>}
    {tips.map(([icon, title, body]) => <View key={icon} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <Ionicons name={icon} size={18} color={colors.accent} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: colors.text, fontWeight: '600', fontSize: wide ? 15 : 13 }}>{title}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: wide ? 14 : 13, lineHeight: wide ? 22 : 20 }}>{body}</Text>
        {icon === 'wifi-outline' && layoutOs() === 'android' &&
          <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20 }}>{t('setup.emulator')}</Text>}
      </View>
    </View>)}
  </View>;
}

export function EntryFrame({ page, busy, back, children, simple = false, addressGuide, onGuideOpen }: {
  page: EntryPage; busy: boolean; back?: ReactNode; children: ReactNode; simple?: boolean; addressGuide?: ReactNode; onGuideOpen?: () => void;
}) {
  const { language } = useTranslation();
  const en = language === 'en';
  const [tour, setTour] = useState(false);
  const { width, wide, tight, guide } = useEntryLayout(simple);
  const brand = <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
    <BrandMark size={wide ? 36 : 28} />
    <Text style={{ color: colors.text, fontSize: wide ? 23 : 19, fontWeight: '600', letterSpacing: -0.6 }}>ANet</Text>
  </View>;
  return <View style={{ width: '100%', maxWidth: wide ? 900 : 448, flexDirection: 'row',
    backgroundColor: colors.card, borderRadius: radius.sheet, ...elevated('floating') }}>
    {wide && <View testID="entry-route" style={{
      flex: 1, minWidth: 0, justifyContent: 'space-between', paddingHorizontal: 34, paddingVertical: 32,
      gap: 30, backgroundColor: mixHex(colors.card, colors.accent, themeMode() === 'dark' ? 0.08 : 0.055),
      borderTopLeftRadius: radius.sheet, borderBottomLeftRadius: radius.sheet,
    }}>
      {brand}
      {addressGuide ?? <>
        <MessageRoute en={en} />
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.text, fontSize: 21, lineHeight: 29, fontWeight: '600' }}>
            {en ? 'Meet your first Agent' : '认识你的第一位数字员工'}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 23 }}>
            {en ? 'Choose a computer and an AI tool. Send a task from any device and get the reply in the same chat.' : '选好电脑和 AI 工具，就能从手机或电脑发出任务，在同一段对话中收到回复。'}
          </Text>
        </View>
      </>}
    </View>}
    <View style={{ flex: 1.14, minWidth: 0, justifyContent: 'center', gap: tight ? 12 : 18,
      paddingVertical: tight ? 18 : 28, paddingHorizontal: width < 520 ? 20 : wide ? 36 : 28 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        {back ?? (!wide ? brand : <View />)}
        {page === 'welcome' && !guide && <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 18, color: colors.textSecondary }}>
          {en ? 'Local-first collaboration for Agents' : '本地优先，让 Agent 在这里协作'}
        </Text>}
        {guide && <Pressable testID="entry-tour-help" accessibilityRole="button" disabled={busy}
          accessibilityState={{ expanded: tour, disabled: busy }}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 5, paddingHorizontal: 10,
            borderRadius: radius.pill, backgroundColor: pressed ? colors.railActiveBg : colors.subtleFill, opacity: busy ? 0.5 : 1 })}
          onPress={() => { onGuideOpen?.(); setTour(true); }}>
          <Ionicons name="help-circle-outline" color={colors.accent} size={17} />
          <Text style={{ color: colors.accent, fontSize: 13, fontWeight: '600' }}>{en ? 'Quick tour' : '新手指南'}</Text>
        </Pressable>}
      </View>
      {children}
      {guide && tour && !busy && <TourOverlay page={page} en={en} close={() => setTour(false)} />}
    </View>
  </View>;
}

export function EntryOption({ local, title, detail, disabled, onPress, children }: {
  local?: boolean; title: string; detail: string; disabled: boolean; onPress: () => void; children?: ReactNode;
}) {
  const [hover, setHover] = useState(false);
  const ink = local ? colors.onAccent : colors.accent;
  return <Pressable testID={local ? 'entry-local' : 'entry-remote'}
    accessibilityRole="button" accessibilityLabel={title} accessibilityHint={detail}
    disabled={disabled} onPress={onPress}
    onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 86,
      borderRadius: radius.control, padding: 16, borderWidth: 1,
      backgroundColor: hover && !disabled ? colors.railActiveBg : local ? colors.tonalBg : colors.card,
      borderColor: hover && !disabled ? colors.accent : local ? mixHex(colors.card, colors.accent, 0.5) : colors.border,
      opacity: pressed || (disabled && !local) ? .6 : 1 })}>
    {children ?? <>
      <View style={{ width: 38, height: 38, borderRadius: radius.control, alignItems: 'center',
        justifyContent: 'center', backgroundColor: local ? colors.accent : colors.tonalBg }}>
        <Ionicons name={local ? 'laptop-outline' : 'globe-outline'} color={ink} size={21} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600', lineHeight: 22 }}>{title}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>{detail}</Text>
      </View>
      <Ionicons name="arrow-forward" color={hover || local ? colors.accent : colors.textSecondary} size={18} />
    </>}
  </Pressable>;
}
