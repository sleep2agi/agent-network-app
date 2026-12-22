import { requireNativeView } from 'expo';
import type { ComponentType } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Platform } from 'react-native';

export interface NativeHtmlPreviewProps {
  html: string;
  style?: StyleProp<ViewStyle>;
}

let cachedView: ComponentType<NativeHtmlPreviewProps> | null | undefined;

export function getNativeHtmlPreviewView(): ComponentType<NativeHtmlPreviewProps> | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  if (cachedView !== undefined) return cachedView;
  try {
    cachedView = requireNativeView<NativeHtmlPreviewProps>('AnetHtmlPreview');
  } catch {
    cachedView = null;
  }
  return cachedView;
}
