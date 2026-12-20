import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { ShareSource } from '../../src/incoming-share';

interface ShareModule extends ShareSource {
  dismiss(id: string): boolean;
  addListener(name: 'onShare', listener: () => void): { remove(): void };
}

// Absent on other platforms, in Expo Go and in older APKs.
export const androidShare = Platform.OS === 'android' ? requireOptionalNativeModule<ShareModule>('AnetShare') : null;
