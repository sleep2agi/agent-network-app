import { Platform } from 'react-native';

// Use local UI faces for both scripts. On desktop, a missing semibold CJK
// weight otherwise often resolves to bold beside much lighter Latin text.
export const studioReadingFont = Platform.OS === 'web' ? {
  fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
  fontSynthesis: 'none',
} : undefined;

// Windows renders Latin digits and CJK more evenly when figures are set
// in the system UI face. Keep the same fallback for names and captions.
export const studioRailFont = Platform.OS === 'web' ? {
  ...studioReadingFont,
  fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif',
} : undefined;
