// v6（admin / 通信欧 2026-12-12）：整窗暖桃洗色被判定为「脏色」，不是中性灰。
//   截图里那层暖桃（248,218,184 / 深色 255,190,130）盖住了真正的底色，看起来像蒙了一层黄。
//   决定：**去掉整窗渐变**，浅色回到 theme.ts 的 #f6f7f9 底 + 白卡片；强调色只用 #375ada
//   （仅标志、链接、选中态）。不恢复实底蓝气泡，也不换一套新彩虹。
//
// 保留这个模块与导出名，是为了让调用点（chat-glow.ts / MobileWindowGlow / 测试）继续编译，
// 但渐变本身返回 null —— 调用方据此不写 backgroundImage。
export type GlowMode = 'light' | 'dark';

/** 已停用：整窗暖桃渐变被移除（v6）。返回 null 表示「不要铺任何渐变」。 */
export function chatCornerGlowGradient(_mode: GlowMode): null {
  return null;
}
