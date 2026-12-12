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
} as const;

registerTranslations(themeStyleTranslations);
