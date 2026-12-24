import { registerTranslations } from './i18n';

// #6142 — 多外观主题风格（独立于浅色 / 深色 / 跟随系统）双语文案。
export const themeStyleTranslations = {
  'themeStyle.title': ['主题风格', 'Theme style'],
  'themeStyle.subtitle': ['切换界面色调与可选轻氛围层，与浅色 / 深色模式自由组合', 'Choose surface tone and optional ambient glow; combines with Light / Dark mode'],
  'themeStyle.neutral.name': ['极简中性', 'Neutral'],
  'themeStyle.neutral.desc': ['纯净中性灰底与白卡片，零背景洗色', 'Crisp neutral canvas and white cards, zero ambient wash'],
  'themeStyle.warm-glow.name': ['暖光氛围', 'Warm Glow'],
  'themeStyle.warm-glow.desc': ['柔和暖黄光晕与温润纸感底色', 'Soft warm amber ambient glow on alabaster surfaces'],
  'themeStyle.mist.name': ['冷雾蓝', 'Mist'],
  'themeStyle.mist.desc': ['静谧冰川灰蓝层次与克制石板蓝强调', 'Quiet glacial blue-gray layers with slate-cobalt accents'],
  'themeStyle.sage.name': ['松烟绿', 'Sage'],
  'themeStyle.sage.desc': ['低饱和松烟纸底与沉静森绿点缀', 'Muted mineral-sage surfaces with calm eucalyptus accents'],
  'themeStyle.dusk.name': ['石墨紫', 'Dusk'],
  'themeStyle.dusk.desc': ['微凉暮色灰底与内敛鸢尾紫强调', 'Subtle plum-graphite surfaces with studio iris accents'],
  // #6745 / #6747 — 主题白点 RGB 手动输入与校验双语文案。
  'themeWhitePoint.title': ['白点 RGB', 'White point RGB'],
  'themeWhitePoint.subtitle': ['手动输入 180–255 整数微调白点色温，即时生效（默认 255, 255, 255）', 'Enter 180–255 integers to tune white-point tint live (default 255, 255, 255)'],
  'themeWhitePoint.range': ['180–255', '180–255'],
  'themeWhitePoint.reset': ['恢复默认', 'Reset'],
  'themeWhitePoint.channelLabel': ['白点 {channel} 通道（180–255）', 'White point {channel} channel (180–255)'],
  'themeWhitePoint.error.empty': ['请填写完整的 R / G / B 数值（180–255），当前配色保持不变', 'Enter R, G, and B values (180–255); current colors stay unchanged'],
  'themeWhitePoint.error.not_integer': ['仅支持整数（180–255），请移除小数或非数字字符', 'Integers only (180–255); remove decimals or non-digits'],
  'themeWhitePoint.error.out_of_rgb_range': ['超出 RGB 有效范围（0–255），请输入 180–255 之间的整数', 'Out of RGB range (0–255); enter an integer between 180 and 255'],
  'themeWhitePoint.error.below_min': ['低于安全白点下限 180，为保证可读对比度请输入 180–255', 'Below safe floor 180; enter 180–255 to preserve readable contrast'],
} as const;

registerTranslations(themeStyleTranslations);
