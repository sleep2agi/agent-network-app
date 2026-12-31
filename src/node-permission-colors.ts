import { colors, mixHex, resolvePalette, themeMode, themeStyle, themeVisualKey } from './theme';

// 权限页把操作色与警告色分开。暖色外框内用中性底与雾蓝选中态，其余主题保留各自的强调色。
// resolvePalette 会应用用户的屏幕白点。不要改写全局 colors 或把颜色固化进 StyleSheet。
function resolvePermissionColors() {
  const mode = themeMode();
  const warm = themeStyle() === 'warm-glow';
  const base = warm ? resolvePalette(mode, 'neutral') : colors;
  const selection = warm ? resolvePalette(mode, 'mist') : base;
  const accent = warm ? mixHex(selection.accent, base.accent, 0.4) : base.accent;
  const failed = mixHex(base.failed, base.text, mode === 'dark' ? 0.4 : 0.2);
  return {
    ...base,
    // 低饱和背景衔接外层导航，卡片和选中态不再叠用暖色。
    bg: warm ? mixHex(base.bg, colors.bg, 0.4) : base.bg,
    textMuted: selection.textMuted,
    accent,
    onAccent: selection.onAccent,
    tonalBg: selection.tonalBg,
    failed,
    riskBg: mixHex(base.card, failed, 0.08),
    // 关闭轨道和未选圆圈从当前文字与卡片取色，调低白点后仍有可见轮廓。
    switchTrackOff: mixHex(selection.textMuted, base.card, 0.19),
    // 滑块有一半露在轨道外，统一用亮色。深色下加深轨道，避免滑块与卡片融在一起。
    switchTrackOn: mode === 'dark' ? mixHex(accent, base.solidBrand, 0.55) : accent,
    switchTrackRisk: mode === 'dark' ? base.failed : failed,
  };
}

// 同一列表内所有行共享当前配色，换明暗、主题或白点时重新计算。
let last: { key: string; palette: ReturnType<typeof resolvePermissionColors> } | undefined;
export function nodePermissionColors() {
  const key = themeVisualKey();
  if (last?.key !== key) last = { key, palette: resolvePermissionColors() };
  return last.palette;
}
