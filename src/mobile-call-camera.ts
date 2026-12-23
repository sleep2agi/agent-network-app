import type { CameraView } from 'expo-camera';
import * as FileSystem from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { randomUUID } from 'expo-crypto';
import type { HubConfig } from './api';
import { uploadImage, toTaskAttachment } from './attach';
import { buildVisionFileName } from './call-vision-delivery';
import { createMobileCallVision } from './mobile-call-vision';

const remove = (uri: string) => FileSystem.deleteAsync(uri, { idempotent: true });

/** Only called from the native camera preview, never from background audio. */
export function bindMobileCamera(cfg: HubConfig, camera: CameraView, visible: () => boolean, onMiss: () => void) {
  const pinned = { ...cfg };
  return createMobileCallVision({
    visible, remove, onMiss,
    capture: () => camera.takePictureAsync({ quality: 0.85, shutterSound: false, exif: false }),
    async encode(uri, width, height, quality) {
      // Passing ImageRef to manipulate can crash the iOS native bridge. Use the URI.
      const context = ImageManipulator.manipulate(uri);
      try {
        const scaled = await context.resize({ width, height }).renderAsync();
        try {
          return await scaled.saveAsync({ format: SaveFormat.JPEG, compress: quality, base64: true });
        } finally { scaled.release(); }
      } finally { context.release(); }
    },
    async upload(frame, current) {
      if (!FileSystem.cacheDirectory || !current()) return null;
      // Native multipart requires a file URI (a web data: URL is not a file).
      const uri = FileSystem.cacheDirectory + 'anet-call-' + randomUUID() + '.jpg';
      try {
        await FileSystem.writeAsStringAsync(uri, frame.data_base64, { encoding: FileSystem.EncodingType.Base64 });
        if (!current()) return null;
        const file = { uri, fileName: buildVisionFileName(frame), mimeType: frame.mime, fileSize: frame.bytes };
        const uploaded = await uploadImage(pinned, file, { networkId: pinned.networkId });
        return uploaded?.file_id ? toTaskAttachment(file, uploaded) : null;
      } finally { await remove(uri).catch(() => {}); }
    },
  });
}
