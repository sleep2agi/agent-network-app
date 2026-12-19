// 数字员工「飞书风格个人名片」组件（#6140 · 1:1 像素级飞书原型还原）。
//
// 视觉与交互规格（对齐 prototype.html 与 feishu-ref.png）：
// - 桌面端：锚定被点头像旁的轻量白底圆角 Popover（宽 380–416px，radius.control=12，透明外部点击 + Esc 关闭，绝无整屏压黑遮罩）；
// - 移动端：底部弹出 Sheet（遵守 modal-footer-rule 与 safe-area-rule）；
// - Header：飞书右上淡蓝柔光渐变 + 真实 AliasAvatar（42×42 + 右下在线绿/离线灰点）+ 岗位名 + 绿色在线胶囊 + 右上分享图标（无 × 号）；
// - Body：飞书经典双栏 KV 布局（左列 82px 灰标签 + 右列正文/飞书蓝链 #3370FF），依次为：
//   部门 → 工号 → 编制职级 → [绑定资产] → 直属上级 → 分隔线 → OKR → 岗位职责 → 绩效复盘（null 时保留占位态）→ 个人链接；
// - Footer：#FAFBFC 浅底双按钮，飞书蓝 #3370FF 主按钮「发消息 / 派任务」+ 白底边框次按钮「AGENTS.md」；
// - 一期不含「运行底座」行；老 Hub / 无受管块节点平滑降级。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import Svg, { Line, Path, Polyline } from 'react-native-svg';
import * as Clipboard from 'expo-clipboard';
import AliasAvatar from './AliasAvatar';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { avatarRadius, onThemeChange, radius, themeMode } from './theme';
import { useModalSafePadding } from './safe-area-runtime';
import {
  buildProfileNodeLink,
  computeProfilePopoverPosition,
  formatDimensionWeight,
  hasDuties,
  hasPerformanceDetails,
  isProfileOnlineStatus,
  type ProfileCardAnchorRect,
  type ProfileCardView,
  type ProfilePerformanceView,
  type ProfileSupervisor,
} from './profile-card-model';
import { t } from './i18n';
import './i18n-profile-card';

export type ProfileCardActions = {
  onClose: () => void;
  /** 点桌面透明外部区域直接关闭全部名片栈（未传时回退 onClose）。 */
  onDismissAll?: () => void;
  /** 点上级蓝链：打开上级名片（由调用方维护栈）。 */
  onOpenSupervisor?: (sup: ProfileSupervisor) => void;
  /** 点部门蓝链：定位组织架构对应部门（返回 true 表示已跳转，false 则由卡片回退复制部门路径）。 */
  onOpenDepartment?: (departmentId: string | undefined, departmentPath: string) => boolean;
  /** 底部「发消息 / 派任务」。 */
  onMessage?: (alias: string) => void;
  /** 「查看原始 AGENTS.md」与底栏「AGENTS.md」。 */
  onOpenRules?: (alias: string) => void;
  /** 复制后的反馈回调（可选）。 */
  onCopied?: (what: 'employeeId' | 'link' | 'department') => void;
};

interface FeishuPalette {
  dark: boolean;
  cardBg: string;
  cardBorder: string;
  divider: string;
  border: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  blue: string;
  blueHover: string;
  blueSoft: string;
  green: string;
  greenSoft: string;
  greenText: string;
  offlineDot: string;
  offlineBg: string;
  offlineText: string;
  tealBg: string;
  tealText: string;
  neutralBg: string;
  neutralText: string;
  panelBg: string;
  panelBorder: string;
  dashedDivider: string;
  redlineBg: string;
  redlineBorder: string;
  redlineText: string;
  perfTrack: string;
  miniCardBg: string;
  footerBg: string;
  shareHoverBg: string;
  tierS: { bg: string; text: string; border: string };
  tierA: { bg: string; text: string; border: string };
  tierB: { bg: string; text: string; border: string };
  tierDefault: { bg: string; text: string; border: string };
  headerGradient: string;
  barGradient: string;
  shadowWeb: string;
}

function feishuPalette(): FeishuPalette {
  if (themeMode() === 'dark') {
    return {
      dark: true,
      cardBg: '#1D2129',
      cardBorder: 'rgba(255, 255, 255, 0.10)',
      divider: 'rgba(255, 255, 255, 0.08)',
      border: 'rgba(255, 255, 255, 0.14)',
      text: '#F2F3F5',
      textSecondary: '#C9CDD4',
      textMuted: '#86909C',
      blue: '#5B8CFF',
      blueHover: '#78A2FF',
      blueSoft: 'rgba(51, 112, 255, 0.20)',
      green: '#23C343',
      greenSoft: 'rgba(0, 180, 42, 0.16)',
      greenText: '#6EE787',
      offlineDot: '#6B7280',
      offlineBg: 'rgba(255, 255, 255, 0.08)',
      offlineText: '#9CA3AF',
      tealBg: 'rgba(13, 148, 136, 0.20)',
      tealText: '#2DD4BF',
      neutralBg: 'rgba(255, 255, 255, 0.08)',
      neutralText: '#C9CDD4',
      panelBg: '#252A34',
      panelBorder: 'rgba(255, 255, 255, 0.09)',
      dashedDivider: 'rgba(255, 255, 255, 0.10)',
      redlineBg: 'rgba(245, 74, 69, 0.16)',
      redlineBorder: '#F54A45',
      redlineText: '#FCA5A5',
      perfTrack: 'rgba(255, 255, 255, 0.12)',
      miniCardBg: '#1D2129',
      footerBg: '#171A21',
      shareHoverBg: 'rgba(255, 255, 255, 0.08)',
      tierS: { bg: 'rgba(255, 125, 0, 0.18)', text: '#FFB65C', border: 'rgba(255, 182, 92, 0.35)' },
      tierA: { bg: 'rgba(51, 112, 255, 0.20)', text: '#78A2FF', border: 'rgba(120, 162, 255, 0.35)' },
      tierB: { bg: 'rgba(0, 180, 42, 0.18)', text: '#6EE787', border: 'rgba(110, 231, 135, 0.35)' },
      tierDefault: { bg: 'rgba(255, 255, 255, 0.08)', text: '#C9CDD4', border: 'rgba(255, 255, 255, 0.14)' },
      headerGradient:
        'radial-gradient(240px 110px at 88% 0%, rgba(51, 112, 255, 0.24), rgba(51, 112, 255, 0) 75%), linear-gradient(180deg, #222836 0%, #1D2129 100%)',
      barGradient: 'linear-gradient(90deg, #3370FF, #5B8CFF)',
      shadowWeb: '0 12px 36px rgba(0, 0, 0, 0.42), 0 2px 8px rgba(0, 0, 0, 0.24)',
    };
  }
  return {
    dark: false,
    cardBg: '#FFFFFF',
    cardBorder: 'rgba(31, 35, 41, 0.06)',
    divider: '#EFF0F1',
    border: '#DEE0E3',
    text: '#1F2329',
    textSecondary: '#646A73',
    textMuted: '#8F959E',
    blue: '#3370FF',
    blueHover: '#245BDB',
    blueSoft: '#EBF2FF',
    green: '#00B42A',
    greenSoft: '#E8FFEA',
    greenText: '#00802B',
    offlineDot: '#C9CDD4',
    offlineBg: '#F2F3F5',
    offlineText: '#8F959E',
    tealBg: '#E6F7F5',
    tealText: '#0D9488',
    neutralBg: '#F2F3F5',
    neutralText: '#646A73',
    panelBg: '#F8F9FA',
    panelBorder: '#EBECEE',
    dashedDivider: '#E5E6EB',
    redlineBg: '#FEECEC',
    redlineBorder: '#F54A45',
    redlineText: '#B91C1C',
    perfTrack: '#E5E6EB',
    miniCardBg: '#FFFFFF',
    footerBg: '#FAFBFC',
    shareHoverBg: 'rgba(31, 35, 41, 0.06)',
    tierS: { bg: '#FFF7E8', text: '#D46B08', border: '#FFD591' },
    tierA: { bg: '#EBF2FF', text: '#3370FF', border: '#ADC6FF' },
    tierB: { bg: '#E8FFEA', text: '#00802B', border: '#B7EB8F' },
    tierDefault: { bg: '#F2F3F5', text: '#646A73', border: '#DEE0E3' },
    headerGradient:
      'radial-gradient(240px 110px at 88% 0%, rgba(51, 112, 255, 0.14), rgba(51, 112, 255, 0) 75%), linear-gradient(180deg, #FAFCFF 0%, #FFFFFF 100%)',
    barGradient: 'linear-gradient(90deg, #3370FF, #5B8CFF)',
    shadowWeb: '0 12px 36px rgba(31, 35, 41, 0.10), 0 2px 8px rgba(31, 35, 41, 0.04)',
  };
}

function gradientStyle(gradient: string, fallbackBg: string): ViewStyle {
  if (Platform.OS === 'web') {
    return { backgroundColor: fallbackBg, backgroundImage: gradient } as ViewStyle;
  }
  return { backgroundColor: fallbackBg, experimental_backgroundImage: gradient } as ViewStyle;
}

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', cursor: 'pointer', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

const MONO_FONT = Platform.select({
  web: '"SFMono-Regular", Consolas, Menlo, monospace',
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

function FeishuShareIcon({ color }: { color: string }) {
  return (
    <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Polyline
        points="16 6 12 2 8 6"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Line
        x1="12"
        y1="2"
        x2="12"
        y2="15"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/** 真实节点头像（复用全端统一的 AliasAvatar，若有独立 avatarUrl 也支持叠加展示并静音回退）。 */
function ProfileAvatar({
  alias,
  avatarUrl,
  online,
  palette,
}: {
  alias: string;
  avatarUrl?: string;
  online: boolean;
  palette: FeishuPalette;
}) {
  const [urlError, setUrlError] = useState(false);
  useEffect(() => { setUrlError(false); }, [alias, avatarUrl]);
  const hasExplicitUri = Boolean(avatarUrl && /^(?:https?:\/\/|data:image\/)/i.test(avatarUrl) && !urlError);
  return (
    <View style={styles.avatarWrap} testID="profile-card-avatar">
      <View style={styles.avatarClip}>
        <AliasAvatar alias={alias} size={42} fixedSize borderless />
        {hasExplicitUri ? (
          <Image
            source={{ uri: avatarUrl! }}
            onError={() => setUrlError(true)}
            style={styles.avatarOverlayImg}
          />
        ) : null}
      </View>
      <View
        testID="profile-card-status-dot"
        style={[
          styles.avatarDot,
          {
            backgroundColor: online ? palette.green : palette.offlineDot,
            borderColor: palette.cardBg,
          },
        ]}
      />
    </View>
  );
}

function KvRow({
  label,
  children,
  testID,
}: {
  label: string;
  children: React.ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.kvRow} testID={testID}>
      <Text style={styles.kvLabel} numberOfLines={1}>
        {label}
      </Text>
      <View style={styles.kvVal}>{children}</View>
    </View>
  );
}

function tierPalette(tier: string, palette: FeishuPalette) {
  const key = tier.trim().toUpperCase();
  if (key === 'S') return palette.tierS;
  if (key === 'A') return palette.tierA;
  if (key === 'B') return palette.tierB;
  return palette.tierDefault;
}

function formatPerfTierText(perf: ProfilePerformanceView): string {
  const tier = perf.tier.trim();
  const score = perf.score;
  if (tier && score !== null) return t('profileCard.tierScore', { tier, score: String(score) });
  if (tier) return t('profileCard.tierOnly', { tier });
  if (score !== null) return t('profileCard.scoreOnly', { score: String(score) });
  return perf.badge;
}

function ProfileCardHeader({
  view,
  palette,
  stackDepth = 1,
  onBack,
  onShare,
}: {
  view: ProfileCardView;
  palette: FeishuPalette;
  stackDepth?: number;
  onBack?: () => void;
  onShare: () => void;
}) {
  const online = isProfileOnlineStatus(view.status);
  const displayName = view.standardName || view.alias;
  const subParts = [view.categoryLabel || view.category, view.grade || view.gradeLine].filter(Boolean);
  const subText = subParts.length ? subParts.join(' · ') : view.alias;

  return (
    <View
      testID="profile-card-header"
      style={[
        styles.header,
        gradientStyle(palette.headerGradient, palette.cardBg),
        { borderBottomColor: palette.divider },
      ]}
    >
      <View style={styles.headLeft}>
        {stackDepth > 1 && onBack ? (
          <Pressable
            onPress={onBack}
            accessibilityRole="button"
            accessibilityLabel={t('profileCard.back')}
            testID="profile-card-back"
            style={({ hovered, pressed }: any) => [
              styles.backBtn,
              WEB_PRESSABLE_RESET,
              hovered && { backgroundColor: palette.shareHoverBg },
              pressed && { opacity: 0.72 },
            ]}
          >
            <Ionicons name="chevron-back" size={16} color={palette.textSecondary} />
          </Pressable>
        ) : null}

        <ProfileAvatar
          alias={view.alias || displayName}
          avatarUrl={view.avatarUrl}
          online={online}
          palette={palette}
        />

        <View style={styles.nameWrap}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1} testID="profile-card-name">
              {displayName}
            </Text>
            <View
              testID="profile-card-status-pill"
              style={[
                styles.statusPill,
                { backgroundColor: online ? palette.greenSoft : palette.offlineBg },
              ]}
            >
              <View
                style={[
                  styles.statusPillDot,
                  { backgroundColor: online ? palette.green : palette.offlineDot },
                ]}
              />
              <Text
                style={[
                  styles.statusPillText,
                  { color: online ? palette.greenText : palette.offlineText },
                ]}
              >
                {online ? t('profileCard.statusOnline') : t('profileCard.statusOffline')}
              </Text>
            </View>
          </View>
          <Text style={styles.subLine} numberOfLines={1} testID="profile-card-subtitle">
            {subText}
          </Text>
        </View>
      </View>

      <Pressable
        onPress={onShare}
        accessibilityRole="button"
        accessibilityLabel={t('profileCard.shareLink')}
        testID="profile-card-share"
        style={({ hovered, pressed }: any) => [
          styles.shareBtn,
          WEB_PRESSABLE_RESET,
          hovered && { backgroundColor: palette.shareHoverBg },
          pressed && { opacity: 0.72 },
        ]}
      >
        {({ hovered }: any) => (
          <FeishuShareIcon color={hovered ? palette.blue : palette.textSecondary} />
        )}
      </Pressable>
    </View>
  );
}

function ProfileCardBody({
  view,
  actions,
  palette,
  onToast,
  hideDepartment = false,
}: {
  view: ProfileCardView;
  actions: ProfileCardActions;
  palette: FeishuPalette;
  onToast: (msg: string) => void;
  /** 嵌入发送者名片（#6277）时，外层已展示部门路径，此处隐藏重复部门行。 */
  hideDepartment?: boolean;
}) {
  const [openOkrs, setOpenOkrs] = useState(false);
  const [openDuties, setOpenDuties] = useState(false);
  const [openPerf, setOpenPerf] = useState(false);
  const [copiedEmp, setCopiedEmp] = useState(false);

  // 切换名片（例如点直属上级蓝链跳转）时自动回到默认折叠态
  const identityKey = `${view.nodeId ?? ''}|${view.alias}`;
  useEffect(() => {
    setOpenOkrs(false);
    setOpenDuties(false);
    setOpenPerf(false);
    setCopiedEmp(false);
  }, [identityKey]);

  useEffect(() => {
    if (!copiedEmp) return;
    const timer = setTimeout(() => setCopiedEmp(false), 1600);
    return () => clearTimeout(timer);
  }, [copiedEmp]);

  const nodeLink = useMemo(() => buildProfileNodeLink(view), [view.nodeId, view.alias, view.employeeId]);
  const departmentText = view.departmentDisplay || (view.departmentPath.length ? view.departmentPath.join('-') : '');

  const copyValue = useCallback(
    async (value: string, label: string, what: 'employeeId' | 'link' | 'department') => {
      if (!value) return;
      try {
        await Clipboard.setStringAsync(value);
      } catch {
        /* 复制失败不打断名片 */
      }
      if (what === 'employeeId') setCopiedEmp(true);
      actions.onCopied?.(what);
      onToast(t('profileCard.copiedToast', { label, value }));
    },
    [actions, onToast],
  );

  const handleDeptPress = useCallback(() => {
    if (!departmentText) return;
    const handled = actions.onOpenDepartment?.(view.departmentId, departmentText);
    if (!handled) {
      void copyValue(departmentText, t('profileCard.department'), 'department');
    }
  }, [actions, copyValue, departmentText, view.departmentId]);

  const catBadgeText = view.categoryLabel || view.category;
  const gradeBadgeText = view.gradeLine && view.gradeLine !== catBadgeText ? view.gradeLine : undefined;
  const isMeCategory = (view.category ?? '').toUpperCase() === 'ME';
  const showGradeRow = Boolean(catBadgeText || gradeBadgeText);

  const perf = view.performance;
  const perfHasDetails = hasPerformanceDetails(view);
  const showPerfRow = view.kind === 'managed' || perf !== null;
  const showOkrRow = view.okrs.length > 0;
  const showDutiesRow = hasDuties(view);
  const showTopInfo = Boolean((!hideDepartment && departmentText) || view.employeeId || showGradeRow || view.assetId || view.supervisor || view.humanSponsor);

  const perfTierColors = perf ? tierPalette(perf.tier, palette) : palette.tierDefault;

  return (
    <View style={styles.body} testID="profile-card-body">
      {/* 1. 部门 */}
      {!hideDepartment && departmentText ? (
        <KvRow label={t('profileCard.department')} testID="profile-card-row-dept">
          <Pressable
            onPress={handleDeptPress}
            accessibilityRole="button"
            style={WEB_PRESSABLE_RESET}
          >
            {({ hovered }: any) => (
              <Text style={[styles.linkText, hovered && styles.linkHover]}>
                {departmentText}
              </Text>
            )}
          </Pressable>
        </KvRow>
      ) : null}

      {/* 2. 工号（独立 Text 节点确保 exact 文本匹配，整块可点复制） */}
      {view.employeeId ? (
        <KvRow label={t('profileCard.employeeId')} testID="profile-card-row-empid">
          <Pressable
            onPress={() => void copyValue(view.employeeId!, t('profileCard.employeeId'), 'employeeId')}
            accessibilityRole="button"
            accessibilityLabel={t('profileCard.copy')}
            testID="profile-card-copy-empid"
            style={[styles.copyChip, WEB_PRESSABLE_RESET]}
          >
            {({ hovered }: any) => (
              <>
                <Text style={[styles.empIdText, hovered && { color: palette.blue }]}>
                  {view.employeeId}
                </Text>
                <Ionicons
                  name={copiedEmp ? 'checkmark' : 'copy-outline'}
                  size={13}
                  color={copiedEmp ? palette.green : hovered ? palette.blue : palette.textMuted}
                />
              </>
            )}
          </Pressable>
        </KvRow>
      ) : null}

      {/* 3. 编制职级（横向彩色胶囊） */}
      {showGradeRow ? (
        <KvRow label={t('profileCard.gradeTitle')} testID="profile-card-row-grade">
          <View style={styles.metaBadges}>
            {catBadgeText ? (
              <View
                style={[
                  styles.metaBadge,
                  { backgroundColor: isMeCategory ? palette.tealBg : palette.blueSoft },
                ]}
              >
                <Text
                  style={[
                    styles.metaBadgeText,
                    styles.metaBadgeStrong,
                    { color: isMeCategory ? palette.tealText : palette.blue },
                  ]}
                >
                  {catBadgeText}
                </Text>
              </View>
            ) : null}
            {gradeBadgeText ? (
              <View style={[styles.metaBadge, { backgroundColor: palette.neutralBg }]}>
                <Text style={[styles.metaBadgeText, { color: palette.neutralText }]}>
                  {gradeBadgeText}
                </Text>
              </View>
            ) : null}
          </View>
        </KvRow>
      ) : null}

      {/* 4. 绑定资产（仅当 assetId 非空） */}
      {view.assetId ? (
        <KvRow label={t('profileCard.asset')} testID="profile-card-row-asset">
          <View style={styles.metaBadges}>
            <View style={[styles.metaBadge, { backgroundColor: palette.tealBg }]}>
              <Text style={[styles.metaBadgeText, styles.metaBadgeStrong, { color: palette.tealText }]}>
                {view.assetId}
              </Text>
            </View>
          </View>
        </KvRow>
      ) : null}

      {/* 5. 直属上级 */}
      {view.supervisor || view.humanSponsor ? (
        <KvRow label={t('profileCard.supervisor')} testID="profile-card-row-supervisor">
          <View style={styles.inlineWrap}>
            {view.supervisor ? (
              <>
                {view.supervisor.clickable && actions.onOpenSupervisor ? (
                  <Pressable
                    onPress={() => actions.onOpenSupervisor?.(view.supervisor!)}
                    accessibilityRole="button"
                    testID="profile-card-supervisor-link"
                    style={WEB_PRESSABLE_RESET}
                  >
                    {({ hovered }: any) => (
                      <Text style={[styles.linkText, hovered && styles.linkHover]}>
                        {view.supervisor!.displayName}
                      </Text>
                    )}
                  </Pressable>
                ) : (
                  <Text style={styles.valText}>{view.supervisor.displayName}</Text>
                )}
                {view.humanSponsor ? (
                  <Text style={styles.mutedInline}>
                    {t('profileCard.humanSponsorParen', { name: view.humanSponsor })}
                  </Text>
                ) : null}
              </>
            ) : view.humanSponsor ? (
              <>
                <Text style={styles.valText}>{view.humanSponsor}</Text>
                <Text style={styles.mutedInline}>{t('profileCard.directHumanSponsor')}</Text>
              </>
            ) : null}
          </View>
        </KvRow>
      ) : null}

      {/* 细分隔线 */}
      {showTopInfo ? <View style={styles.divider} /> : null}

      {/* 6. OKR（严格第一折叠位，默认折叠） */}
      {showOkrRow ? (
        <KvRow label={t('profileCard.okrs')} testID="profile-card-row-okr">
          <Pressable
            onPress={() => setOpenOkrs((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: openOkrs }}
            testID="profile-card-toggle-okr"
            style={[styles.collapseTrigger, WEB_PRESSABLE_RESET]}
          >
            {({ hovered }: any) => (
              <>
                <Text style={[styles.linkText, hovered && styles.linkHover]}>
                  {openOkrs
                    ? t('profileCard.okrCollapse')
                    : t('profileCard.okrExpand', { count: String(view.okrs.length) })}
                </Text>
                <Text style={[styles.chev, openOkrs && styles.chevOpen]}>▾</Text>
              </>
            )}
          </Pressable>
          {openOkrs ? (
            <View style={styles.collapsePanel} testID="profile-card-panel-okr">
              {view.okrs.map((kr, idx) => (
                <View
                  key={kr.id || String(idx)}
                  style={[
                    styles.krItem,
                    idx === 0 && styles.krItemFirst,
                    idx === view.okrs.length - 1 && styles.krItemLast,
                  ]}
                >
                  <View style={styles.krRow}>
                    <View style={styles.krTag}>
                      <Text style={styles.krTagText}>{kr.id || `KR${idx + 1}`}</Text>
                    </View>
                    <Text style={styles.krBodyText}>{kr.text}</Text>
                  </View>
                </View>
              ))}
            </View>
          ) : null}
        </KvRow>
      ) : null}

      {/* 7. 岗位职责（严格第二折叠位，默认折叠） */}
      {showDutiesRow ? (
        <KvRow label={t('profileCard.duties')} testID="profile-card-row-duties">
          <Pressable
            onPress={() => setOpenDuties((v) => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: openDuties }}
            testID="profile-card-toggle-duties"
            style={[styles.collapseTrigger, WEB_PRESSABLE_RESET]}
          >
            {({ hovered }: any) => (
              <>
                <Text style={[styles.linkText, hovered && styles.linkHover]}>
                  {openDuties ? t('profileCard.dutiesCollapse') : t('profileCard.dutiesExpand')}
                </Text>
                <Text style={[styles.chev, openDuties && styles.chevOpen]}>▾</Text>
              </>
            )}
          </Pressable>
          {openDuties ? (
            <View style={styles.collapsePanel} testID="profile-card-panel-duties">
              {view.mission ? (
                <View style={styles.jdSec}>
                  <Text style={styles.jdTitle}>{t('profileCard.mission')}</Text>
                  <Text style={styles.jdBody}>{view.mission}</Text>
                </View>
              ) : null}
              {view.dos.length > 0 ? (
                <View style={styles.jdSec}>
                  <Text style={styles.jdTitle}>{t('profileCard.dos')}</Text>
                  <View style={styles.jdList}>
                    {view.dos.map((item, i) => (
                      <View key={String(i)} style={styles.jdListItem}>
                        <Text style={styles.jdListNum}>{i + 1}.</Text>
                        <Text style={styles.jdListText}>{item}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
              {view.donts.length > 0 ? (
                <View style={styles.jdSec}>
                  <Text style={styles.jdTitle}>{t('profileCard.donts')}</Text>
                  <View style={styles.jdList}>
                    {view.donts.map((item, i) => (
                      <View key={String(i)} style={styles.jdListItem}>
                        <Text style={styles.jdListNum}>{i + 1}.</Text>
                        <Text style={styles.jdListText}>{item}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
              {view.contract ? (
                <View style={styles.jdSec}>
                  <Text style={styles.jdTitle}>{t('profileCard.contract')}</Text>
                  <Text style={styles.jdBody}>{view.contract}</Text>
                </View>
              ) : null}
              {view.redline ? (
                <View style={[styles.jdSec, styles.jdSecLast]}>
                  <Text style={styles.jdTitle}>{t('profileCard.redline')}</Text>
                  <View style={styles.redlineBox} testID="profile-card-redline-box">
                    <Text style={styles.redlineText}>{view.redline}</Text>
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}
        </KvRow>
      ) : null}

      {/* 8. 绩效复盘（严格第三折叠位；performance==null 时绝不整行隐藏，保留占位行！） */}
      {showPerfRow ? (
        <KvRow label={t('profileCard.performance')} testID="profile-card-row-perf">
          {perf ? (
            <>
              <Pressable
                onPress={() => perfHasDetails && setOpenPerf((v) => !v)}
                disabled={!perfHasDetails}
                accessibilityRole="button"
                accessibilityState={{ expanded: openPerf && perfHasDetails }}
                testID="profile-card-toggle-perf"
                style={[styles.collapseTrigger, perfHasDetails && WEB_PRESSABLE_RESET]}
              >
                {({ hovered }: any) => (
                  <View style={styles.perfSummary}>
                    <View
                      testID="profile-card-perf-tier"
                      style={[
                        styles.tierBadge,
                        {
                          backgroundColor: perfTierColors.bg,
                          borderColor: perfTierColors.border,
                        },
                      ]}
                    >
                      <Text style={[styles.tierBadgeText, { color: perfTierColors.text }]}>
                        {formatPerfTierText(perf)}
                      </Text>
                    </View>
                    {perfHasDetails ? (
                      <>
                        <Text style={[styles.linkText, hovered && styles.linkHover]}>
                          {openPerf ? t('profileCard.perfCollapse') : t('profileCard.perfExpand')}
                        </Text>
                        <Text style={[styles.chev, openPerf && styles.chevOpen]}>▾</Text>
                      </>
                    ) : null}
                  </View>
                )}
              </Pressable>
              {openPerf && perfHasDetails ? (
                <View style={styles.collapsePanel} testID="profile-card-panel-perf">
                  {perf.dimensions.map((d, idx) => {
                    const score = typeof d.score === 'number' && Number.isFinite(d.score) ? d.score : 0;
                    const pct = Math.max(0, Math.min(100, score));
                    const wText = formatDimensionWeight(d.weight);
                    return (
                      <View key={d.name || String(idx)} style={styles.perfDim}>
                        <View style={styles.perfDimHead}>
                          <Text style={styles.perfDimLabel} numberOfLines={1}>
                            {d.name}
                            {wText ? t('profileCard.weightParen', { weight: wText }) : ''}
                          </Text>
                          <Text style={styles.perfDimScore}>
                            {typeof d.score === 'number'
                              ? t('profileCard.scorePoints', { score: String(d.score) })
                              : '—'}
                          </Text>
                        </View>
                        <View style={styles.perfBarBg}>
                          <View
                            style={[
                              styles.perfBarFill,
                              gradientStyle(palette.barGradient, palette.blue),
                              { width: `${pct}%` },
                            ]}
                          />
                        </View>
                      </View>
                    );
                  })}

                  {perf.fpyLabel || perf.auditSummary ? (
                    <View style={styles.perfMetaGrid} testID="profile-card-perf-meta-grid">
                      {perf.fpyLabel ? (
                        <View style={styles.perfMiniCard}>
                          <Text style={styles.perfMiniK}>{t('profileCard.fpy')}</Text>
                          <Text style={styles.perfMiniV}>{perf.fpyLabel}</Text>
                        </View>
                      ) : null}
                      {perf.auditSummary ? (
                        <View style={styles.perfMiniCard}>
                          <Text style={styles.perfMiniK}>{t('profileCard.audit')}</Text>
                          <Text style={styles.perfMiniVSmall}>{perf.auditSummary}</Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {perf.weeklyReviewPatch ? (
                    <View style={styles.perfPatch}>
                      <Text style={styles.perfPatchText}>
                        <Text style={styles.perfPatchStrong}>{t('profileCard.weekly')}</Text>
                        {perf.weeklyReviewPatch}
                      </Text>
                    </View>
                  ) : null}

                  <Text style={styles.perfFootnote}>{t('profileCard.perfFootnote')}</Text>
                </View>
              ) : null}
            </>
          ) : (
            <>
              <Pressable
                onPress={() => setOpenPerf((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: openPerf }}
                testID="profile-card-toggle-perf"
                style={[styles.collapseTrigger, WEB_PRESSABLE_RESET]}
              >
                {({ hovered }: any) => (
                  <View style={styles.perfSummary}>
                    <View
                      testID="profile-card-perf-pending-pill"
                      style={[styles.metaBadge, { backgroundColor: palette.neutralBg }]}
                    >
                      <Text style={[styles.metaBadgeText, { color: palette.neutralText }]}>
                        {t('profileCard.perfPending')}
                      </Text>
                    </View>
                    <Text style={[styles.linkTextSmall, hovered && styles.linkHover]}>
                      {openPerf ? t('profileCard.perfPendingCollapse') : t('profileCard.perfPendingExpand')}
                    </Text>
                    <Text style={[styles.chev, openPerf && styles.chevOpen]}>▾</Text>
                  </View>
                )}
              </Pressable>
              {openPerf ? (
                <View style={styles.collapsePanel} testID="profile-card-panel-perf-pending">
                  <Text style={styles.perfPendingHint}>{t('profileCard.perfPendingHint')}</Text>
                </View>
              ) : null}
            </>
          )}
        </KvRow>
      ) : null}

      {/* 9. 个人链接（复制链接 | 查看原始 AGENTS.md） */}
      <KvRow label={t('profileCard.personalLink')} testID="profile-card-row-link">
        <View style={styles.inlineWrap}>
          <Pressable
            onPress={() => void copyValue(nodeLink, t('profileCard.personalLink'), 'link')}
            accessibilityRole="button"
            testID="profile-card-copy-link"
            style={WEB_PRESSABLE_RESET}
          >
            {({ hovered }: any) => (
              <Text style={[styles.linkText, hovered && styles.linkHover]}>
                {t('profileCard.copyLink')}
              </Text>
            )}
          </Pressable>
          {view.rawRulesAvailable && actions.onOpenRules ? (
            <>
              <Text style={styles.linkSep}>|</Text>
              <Pressable
                onPress={() => actions.onOpenRules?.(view.alias)}
                accessibilityRole="button"
                testID="profile-card-view-rules"
                style={WEB_PRESSABLE_RESET}
              >
                {({ hovered }: any) => (
                  <Text style={[styles.linkText, hovered && styles.linkHover]}>
                    {t('profileCard.viewRules')}
                  </Text>
                )}
              </Pressable>
            </>
          ) : null}
        </View>
      </KvRow>

      {/* 无托管档案节点的平滑降级提示（不报红） */}
      {view.degraded ? (
        <Text style={styles.degraded} testID="profile-card-degraded-note">
          {view.degradedReason === 'not_found'
            ? t('profileCard.degradedNotFound')
            : t('profileCard.degradedNoProfile')}
        </Text>
      ) : null}
    </View>
  );
}

function ProfileCardFooter({
  view,
  actions,
  palette,
}: {
  view: ProfileCardView;
  actions: ProfileCardActions;
  palette: FeishuPalette;
}) {
  const showMsg = Boolean(actions.onMessage);
  const showRules = Boolean(view.rawRulesAvailable && actions.onOpenRules);
  if (!showMsg && !showRules) return null;

  return (
    <View style={styles.footer} testID="profile-card-footer">
      {showMsg ? (
        <Pressable
          onPress={() => actions.onMessage?.(view.alias)}
          accessibilityRole="button"
          testID="profile-card-message-btn"
          style={({ hovered, pressed }: any) => [
            styles.primaryBtn,
            WEB_PRESSABLE_RESET,
            { backgroundColor: hovered ? palette.blueHover : palette.blue },
            pressed && { opacity: 0.88 },
          ]}
        >
          <Text style={styles.primaryBtnText}>{t('profileCard.messageAction')}</Text>
        </Pressable>
      ) : null}
      {showRules ? (
        <Pressable
          onPress={() => actions.onOpenRules?.(view.alias)}
          accessibilityRole="button"
          testID="profile-card-rules-btn"
          style={({ hovered, pressed }: any) => [
            styles.secondaryBtn,
            WEB_PRESSABLE_RESET,
            hovered && { borderColor: palette.blue },
            pressed && { opacity: 0.82 },
          ]}
        >
          {({ hovered }: any) => (
            <Text style={[styles.secondaryBtnText, hovered && { color: palette.blue }]}>
              {t('profileCard.rulesShort')}
            </Text>
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

export function ProfileCard({
  view,
  actions,
  compact,
  showMessage = true,
  embedded = false,
  stackDepth = 1,
}: {
  view: ProfileCardView;
  actions: ProfileCardActions;
  compact: boolean;
  /** 浮层宿主会把底栏放在 ScrollView 之外（弹窗规则），此时传 false。 */
  showMessage?: boolean;
  /** 聊天名片已有头像和关闭按钮，嵌入时只补充岗位和组织资料（#6277）。 */
  embedded?: boolean;
  stackDepth?: number;
}) {
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick((v) => v + 1)), []);
  const palette = useMemo(() => feishuPalette(), [themeTick]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const pad = useModalSafePadding('overlay');

  useEffect(() => {
    if (!toastMsg) return;
    const timer = setTimeout(() => setToastMsg(null), 2000);
    return () => clearTimeout(timer);
  }, [toastMsg]);

  const onShare = useCallback(async () => {
    const link = buildProfileNodeLink(view);
    try {
      await Clipboard.setStringAsync(link);
    } catch {
      /* 忽略 */
    }
    actions.onCopied?.('link');
    setToastMsg(t('profileCard.copiedToast', { label: t('profileCard.personalLink'), value: link }));
  }, [actions, view]);

  const cardIdentityKey = `${view.nodeId ?? ''}|${view.alias}`;
  const embeddedSub = [view.categoryLabel || view.category, view.gradeLine].filter(Boolean).join(' · ');
  return (
    <View style={embedded ? null : [styles.inlineCard, compact && { paddingBottom: pad.paddingBottom }]}>
      {embedded ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 4, gap: 2 }}>
          <Text style={{ color: palette.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>
            {view.standardName || view.alias}
          </Text>
          {embeddedSub ? (
            <Text style={{ color: palette.textMuted, fontSize: 12 }} numberOfLines={1}>
              {embeddedSub}
            </Text>
          ) : null}
        </View>
      ) : (
        <ProfileCardHeader
          view={view}
          palette={palette}
          stackDepth={stackDepth}
          onBack={actions.onClose}
          onShare={() => void onShare()}
        />
      )}
      <ProfileCardBody
        key={cardIdentityKey}
        view={view}
        actions={actions}
        palette={palette}
        onToast={setToastMsg}
        hideDepartment={embedded}
      />
      {showMessage ? <ProfileCardFooter view={view} actions={actions} palette={palette} /> : null}
      {toastMsg ? (
        <View pointerEvents="none" style={styles.toast} testID="profile-card-toast">
          <Text style={styles.toastText} numberOfLines={1}>
            {toastMsg}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * 浮层宿主：
 * - 桌面端（width >= 700）：锚定被点头像旁的飞书轻量白底 Popover，完全透明外部点击 + Esc 关闭，绝不压黑整屏；
 * - 移动端（width < 700）：底部 Sheet，正文在可收缩 ScrollView 中，按钮栏严格在 ScrollView 之外。
 */
export function ProfileCardModal({
  preview,
  view,
  actions,
  visible,
  anchorRect = null,
  stackDepth = 1,
}: {
  preview?: React.ReactNode;
  view: ProfileCardView | null;
  actions: ProfileCardActions;
  visible: boolean;
  anchorRect?: ProfileCardAnchorRect | null;
  stackDepth?: number;
}) {
  const { width, height } = useWindowDimensions();
  const compact = width < 700;
  const pad = useModalSafePadding('overlay');
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick((v) => v + 1)), []);
  const palette = useMemo(() => feishuPalette(), [themeTick]);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!toastMsg) return;
    const timer = setTimeout(() => setToastMsg(null), 2000);
    return () => clearTimeout(timer);
  }, [toastMsg]);

  useEffect(() => {
    if (!visible) setToastMsg(null);
  }, [visible]);

  const onCloseRef = useRef(actions.onClose);
  onCloseRef.current = actions.onClose;
  const lastEscAtRef = useRef(0);
  const onModalRequestClose = useCallback(() => {
    // RN Web 的 Modal 在 keyup 也会触发 onRequestClose，防同一次 Escape 连弹两次栈。
    if (Date.now() - lastEscAtRef.current < 250) return;
    onCloseRef.current();
  }, []);
  // P2：点上级蓝链入栈后，原按钮卸载 → 焦点脱离 dialog，Esc 就关不掉了。
  // 挂 window 级 keydown，栈怎么变（push / 回退）都能随时关。
  useEffect(() => {
    if (!visible) return;
    const doc = (globalThis as any).document;
    if (!doc?.addEventListener) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation?.();
        e.stopPropagation?.();
        lastEscAtRef.current = Date.now();
        onCloseRef.current();
      }
    };
    doc.addEventListener('keydown', onKey, true);
    return () => doc.removeEventListener('keydown', onKey, true);
  }, [visible]);

  const pos = useMemo(
    () =>
      computeProfilePopoverPosition({
        viewportWidth: width || 1280,
        viewportHeight: height || 840,
        anchorRect,
        cardWidth: 416,
        margin: 12,
        topSafe: Math.max(12, pad.paddingTop),
        bottomSafe: Math.max(12, pad.paddingBottom),
      }),
    [width, height, anchorRect, pad.paddingTop, pad.paddingBottom],
  );

  const handleShare = useCallback(async () => {
    if (!view) return;
    const link = buildProfileNodeLink(view);
    try {
      await Clipboard.setStringAsync(link);
    } catch {
      /* 忽略 */
    }
    actions.onCopied?.('link');
    setToastMsg(t('profileCard.copiedToast', { label: t('profileCard.personalLink'), value: link }));
  }, [actions, view]);

  if (!view) return null;

  const dismissAll = actions.onDismissAll ?? actions.onClose;
  const shadowStyle = Platform.OS === 'web'
    ? ({ boxShadow: palette.shadowWeb } as ViewStyle)
    : {
        shadowColor: '#1F2329',
        shadowOpacity: palette.dark ? 0.42 : 0.12,
        shadowOffset: { width: 0, height: 10 },
        shadowRadius: 28,
        elevation: 10,
      };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={compact ? 'slide' : 'fade'}
      onRequestClose={onModalRequestClose}
    >
      <View
        style={compact ? styles.backdropMobile : styles.backdropDesktop}
        testID="profile-card-modal-root"
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={dismissAll}
          accessibilityRole="button"
          accessibilityLabel={t('profileCard.close')}
          testID="profile-card-backdrop"
        />

        <View
          testID="profile-card-popover"
          accessibilityViewIsModal
          {...(Platform.OS === 'web'
            ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': view.standardName || view.alias } as any)
            : {})}
          style={[
            styles.cardShell,
            shadowStyle,
            compact
              ? [styles.sheetBottom, { paddingBottom: pad.paddingBottom }]
              : [
                  styles.desktopPopover,
                  {
                    top: pos.top,
                    left: pos.left,
                    width: pos.width,
                    maxHeight: pos.maxHeight,
                  },
                ],
          ]}
        >
          {preview ?? (<>
          <ProfileCardHeader
            view={view}
            palette={palette}
            stackDepth={stackDepth}
            onBack={actions.onClose}
            onShare={() => void handleShare()}
          />

          <ScrollView
            key={`${view.nodeId ?? ''}|${view.alias}`}
            style={styles.scroll}
            showsVerticalScrollIndicator={!compact}
          >
            <ProfileCardBody
              key={`${view.nodeId ?? ''}|${view.alias}`}
              view={view}
              actions={actions}
              palette={palette}
              onToast={setToastMsg}
            />
          </ScrollView>

          <ProfileCardFooter view={view} actions={actions} palette={palette} />

          {toastMsg ? (
            <View pointerEvents="none" style={styles.toast} testID="profile-card-toast">
              <Text style={styles.toastText} numberOfLines={1}>
                {toastMsg}
              </Text>
            </View>
          ) : null}
          </>)}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = () => {
  const p = feishuPalette();
  return StyleSheet.create({
    backdropDesktop: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    backdropMobile: {
      flex: 1,
      backgroundColor: 'rgba(16, 24, 40, 0.28)',
      justifyContent: 'flex-end',
    },
    cardShell: {
      backgroundColor: p.cardBg,
      borderWidth: 1,
      borderColor: p.cardBorder,
      overflow: 'hidden',
    },
    desktopPopover: {
      position: 'absolute',
      borderRadius: radius.control,
    },
    sheetBottom: {
      width: '100%',
      maxHeight: '82%',
      borderTopLeftRadius: radius.sheet,
      borderTopRightRadius: radius.sheet,
    },
    inlineCard: {
      backgroundColor: p.cardBg,
      borderRadius: radius.control,
      borderWidth: 1,
      borderColor: p.cardBorder,
      overflow: 'hidden',
    },
    scroll: {
      flexGrow: 0,
      flexShrink: 1,
    },

    // Header (.feishu-card-top)
    header: {
      paddingTop: 20,
      paddingHorizontal: 22,
      paddingBottom: 16,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      borderBottomWidth: 1,
      borderBottomColor: p.divider,
    },
    headLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      flex: 1,
      minWidth: 0,
    },
    backBtn: {
      width: 26,
      height: 26,
      borderRadius: radius.item,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: -6,
      marginRight: -4,
      flexShrink: 0,
    },
    avatarWrap: {
      width: 42,
      height: 42,
      position: 'relative',
      flexShrink: 0,
    },
    avatarClip: {
      width: 42,
      height: 42,
      borderRadius: avatarRadius(42),
      overflow: 'hidden',
    },
    avatarOverlayImg: {
      position: 'absolute',
      top: 0,
      left: 0,
      width: 42,
      height: 42,
      borderRadius: avatarRadius(42),
    },
    avatarDot: {
      position: 'absolute',
      right: -1,
      bottom: -1,
      width: 11,
      height: 11,
      borderRadius: radius.pill,
      borderWidth: 2,
    },
    nameWrap: {
      flex: 1,
      minWidth: 0,
    },
    nameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
    },
    name: {
      fontSize: 17,
      fontWeight: '600',
      color: p.text,
      letterSpacing: -0.2,
      flexShrink: 1,
    },
    statusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 7,
      paddingVertical: 1,
      borderRadius: radius.pill,
    },
    statusPillDot: {
      width: 5,
      height: 5,
      borderRadius: radius.pill,
    },
    statusPillText: {
      fontSize: 11,
      fontWeight: '500',
      lineHeight: 16,
    },
    subLine: {
      fontSize: 12,
      color: p.textMuted,
      marginTop: 2,
      lineHeight: 17,
    },
    shareBtn: {
      width: 30,
      height: 30,
      borderRadius: radius.item,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },

    // Body (.fc-body & .kv-row)
    body: {
      paddingTop: 12,
      paddingHorizontal: 22,
      paddingBottom: 18,
    },
    kvRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      paddingVertical: 9,
    },
    kvLabel: {
      width: 82,
      flexShrink: 0,
      color: p.textMuted,
      fontSize: 13,
      lineHeight: 20,
      paddingTop: 1,
    },
    kvVal: {
      flex: 1,
      minWidth: 0,
    },
    valText: {
      fontSize: 13.5,
      lineHeight: 20,
      color: p.text,
    },
    linkText: {
      fontSize: 13.5,
      lineHeight: 20,
      color: p.blue,
    },
    linkTextSmall: {
      fontSize: 12.5,
      lineHeight: 19,
      color: p.blue,
    },
    linkHover: {
      color: p.blueHover,
      textDecorationLine: 'underline',
    },
    linkSep: {
      color: p.border,
      marginHorizontal: 8,
      fontSize: 13,
      lineHeight: 20,
    },
    copyChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      alignSelf: 'flex-start',
    },
    empIdText: {
      fontFamily: MONO_FONT,
      fontSize: 13,
      lineHeight: 20,
      color: p.text,
    },
    metaBadges: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 5,
    },
    metaBadge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: radius.mark,
    },
    metaBadgeText: {
      fontSize: 11.5,
      lineHeight: 17,
    },
    metaBadgeStrong: {
      fontWeight: '500',
    },
    inlineWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
    },
    mutedInline: {
      fontSize: 12,
      lineHeight: 20,
      color: p.textMuted,
    },
    divider: {
      height: 1,
      backgroundColor: p.divider,
      marginVertical: 6,
    },

    // Collapsible sections
    collapseTrigger: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      alignSelf: 'flex-start',
    },
    chev: {
      fontSize: 11,
      color: p.blue,
      lineHeight: 18,
    },
    chevOpen: {
      transform: [{ rotate: '180deg' }],
    },
    collapsePanel: {
      marginTop: 8,
      backgroundColor: p.panelBg,
      borderWidth: 1,
      borderColor: p.panelBorder,
      borderRadius: radius.item,
      paddingVertical: 11,
      paddingHorizontal: 12,
    },

    // OKR
    krItem: {
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: p.dashedDivider,
      borderStyle: 'dashed',
    },
    krItemFirst: {
      paddingTop: 0,
    },
    krItemLast: {
      borderBottomWidth: 0,
      paddingBottom: 0,
    },
    krRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
    },
    krTag: {
      backgroundColor: p.blueSoft,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: radius.mark,
      marginTop: 1,
      flexShrink: 0,
    },
    krTagText: {
      fontSize: 11,
      fontWeight: '600',
      color: p.blue,
      lineHeight: 16,
    },
    krBodyText: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 19,
      color: p.text,
    },

    // JD / Duties
    jdSec: {
      marginBottom: 9,
    },
    jdSecLast: {
      marginBottom: 0,
    },
    jdTitle: {
      fontSize: 11.5,
      fontWeight: '600',
      color: p.textSecondary,
      marginBottom: 4,
      lineHeight: 17,
    },
    jdBody: {
      fontSize: 12.5,
      lineHeight: 19,
      color: p.text,
    },
    jdList: {
      gap: 3,
    },
    jdListItem: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 5,
    },
    jdListNum: {
      fontSize: 12.5,
      lineHeight: 19,
      color: p.textSecondary,
      width: 14,
      flexShrink: 0,
    },
    jdListText: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 19,
      color: p.text,
    },
    redlineBox: {
      backgroundColor: p.redlineBg,
      borderLeftWidth: 3,
      borderLeftColor: p.redlineBorder,
      paddingVertical: 7,
      paddingHorizontal: 9,
      borderRadius: radius.mark,
    },
    redlineText: {
      fontSize: 12,
      lineHeight: 18,
      color: p.redlineText,
    },

    // Performance
    perfSummary: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    tierBadge: {
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: radius.mark,
      borderWidth: 1,
    },
    tierBadgeText: {
      fontSize: 11,
      fontWeight: '600',
      lineHeight: 16,
    },
    perfDim: {
      marginBottom: 7,
    },
    perfDimHead: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 8,
      marginBottom: 3,
    },
    perfDimLabel: {
      flex: 1,
      fontSize: 11.5,
      color: p.textSecondary,
      lineHeight: 16,
    },
    perfDimScore: {
      fontSize: 11.5,
      fontWeight: '600',
      color: p.text,
      lineHeight: 16,
    },
    perfBarBg: {
      height: 6,
      backgroundColor: p.perfTrack,
      borderRadius: radius.pill,
      overflow: 'hidden',
    },
    perfBarFill: {
      height: '100%',
      borderRadius: radius.pill,
    },
    perfMetaGrid: {
      flexDirection: 'row',
      gap: 6,
      marginTop: 9,
      marginBottom: 8,
    },
    perfMiniCard: {
      flex: 1,
      backgroundColor: p.miniCardBg,
      borderWidth: 1,
      borderColor: p.panelBorder,
      borderRadius: radius.item,
      paddingVertical: 6,
      paddingHorizontal: 8,
    },
    perfMiniK: {
      fontSize: 11,
      color: p.textMuted,
      lineHeight: 15,
    },
    perfMiniV: {
      fontSize: 12.5,
      fontWeight: '600',
      color: p.text,
      marginTop: 1,
      lineHeight: 18,
    },
    perfMiniVSmall: {
      fontSize: 11.5,
      fontWeight: '600',
      color: p.text,
      marginTop: 1,
      lineHeight: 17,
    },
    perfPatch: {
      backgroundColor: p.miniCardBg,
      borderWidth: 1,
      borderColor: p.panelBorder,
      borderRadius: radius.item,
      paddingVertical: 7,
      paddingHorizontal: 9,
      marginTop: 6,
    },
    perfPatchText: {
      fontSize: 11.5,
      lineHeight: 17,
      color: p.textSecondary,
    },
    perfPatchStrong: {
      fontWeight: '600',
      color: p.text,
    },
    perfFootnote: {
      fontSize: 11,
      lineHeight: 16,
      color: p.textMuted,
      marginTop: 7,
    },
    perfPendingHint: {
      fontSize: 12,
      lineHeight: 18,
      color: p.textSecondary,
    },

    // Footer (.fc-footer)
    footer: {
      paddingTop: 12,
      paddingHorizontal: 22,
      paddingBottom: 16,
      borderTopWidth: 1,
      borderTopColor: p.divider,
      backgroundColor: p.footerBg,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    primaryBtn: {
      flex: 1,
      height: 34,
      borderRadius: radius.item,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
    },
    primaryBtnText: {
      color: '#FFFFFF',
      fontSize: 13,
      fontWeight: '500',
    },
    secondaryBtn: {
      height: 34,
      paddingHorizontal: 12,
      borderRadius: radius.item,
      borderWidth: 1,
      borderColor: p.border,
      backgroundColor: p.cardBg,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryBtnText: {
      color: p.text,
      fontSize: 12.5,
      fontWeight: '500',
    },

    degraded: {
      fontSize: 11.5,
      lineHeight: 17,
      color: p.textMuted,
      marginTop: 8,
      textAlign: 'center',
    },

    // Subtle toast inside card
    toast: {
      position: 'absolute',
      bottom: 62,
      alignSelf: 'center',
      maxWidth: '90%',
      backgroundColor: '#1F2329',
      paddingVertical: 7,
      paddingHorizontal: 14,
      borderRadius: radius.item,
    },
    toastText: {
      color: '#FFFFFF',
      fontSize: 12,
      lineHeight: 17,
    },
  });
};

// 主题切换后重建：模块级 StyleSheet 只求值一次，不重建会把切换前的颜色冻住（theme-frozen-styles 门禁）。
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
