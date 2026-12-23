import { Platform } from 'react-native';

// Use local UI faces for both scripts. On desktop, a missing semibold CJK
// weight otherwise often resolves to bold beside much lighter Latin text.
export const studioReadingFont = Platform.OS === 'web' ? {
  fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
  fontSynthesis: 'none',
} : undefined;
