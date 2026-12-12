// ck-style (self-executing; run by scripts/run-tests.mjs — NOT bun:test).
// #6144: iOS / mobile gallery video picker normalization, MIME/filename fallbacks,
// pre-upload size guard, draft preview classification, and ChatScreen/DmChatScreen/app.json contracts.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

import {
  checkPickedOversize,
  effectiveHubUploadMaxBytes,
  extractMediaExt,
  formatVideoDuration,
  isVideoMedia,
  normalizePickedGalleryAsset,
  videoExtFromMime,
  videoMimeFromExt,
} from './media-picker-model';
import {
  addToDraft,
  draftCountLabel,
  draftImageCount,
  draftVideoCount,
  isDraftImage,
  isDraftVideo,
  MAX_UPLOAD_BYTES,
  planCompression,
  sendBlocker,
  willCompressBeforeUpload,
} from './image-draft';
import { mimeFromName } from './attach-download';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';

let ck = 0;
const check = (cond: boolean, msg: string) => {
  assert.ok(cond, msg);
  ck++;
};

// ── 1. iOS PHAsset .mov / .mp4 & missing metadata normalization ──────────────
{
  const iosMov = normalizePickedGalleryAsset(
    {
      uri: 'file:///var/mobile/Containers/Data/Application/X/Library/Caches/ImagePicker/ABC.MOV',
      type: 'video',
      fileName: 'IMG_1234.MOV',
      mimeType: 'video/quicktime',
      fileSize: 5_242_880,
      width: 1920,
      height: 1080,
      duration: 12_340,
    },
    0,
  );
  check(
    iosMov.fileName === 'IMG_1234.MOV' &&
      iosMov.mimeType === 'video/quicktime' &&
      iosMov.fileSize === 5_242_880 &&
      iosMov.durationMs === 12_340 &&
      isDraftVideo(iosMov) &&
      !isDraftImage(iosMov),
    'iOS PHAsset .MOV preserves original filename, video/quicktime MIME, size, duration, and classifies as video (not image)',
  );

  // iOS Limited Photo Library access: fileName=null, mimeType=undefined, URI has .mov
  const limitedMov = normalizePickedGalleryAsset(
    {
      uri: 'file:///Library/Caches/ImagePicker/9F2A.mov?foo=bar',
      type: 'video',
      fileName: null,
      mimeType: undefined,
      fileSize: 3_100_000,
      duration: 8_400,
    },
    0,
  );
  check(
    limitedMov.fileName === 'video-1.mov' &&
      limitedMov.mimeType === 'video/quicktime' &&
      limitedMov.durationMs === 8_400 &&
      !isDraftImage(limitedMov),
    'missing fileName/mimeType on iOS .mov derives video-1.mov and video/quicktime (never image-1.jpg or octet-stream)',
  );

  // Extensionless fileName + generic application/octet-stream MIME + .mp4 URI
  const octetMp4 = normalizePickedGalleryAsset(
    {
      uri: 'file:///tmp/ScreenRecording_01.MP4',
      type: 'video',
      fileName: 'ScreenRecording_01',
      mimeType: 'application/octet-stream',
      fileSize: 8_500_000,
    },
    1,
  );
  check(
    octetMp4.fileName === 'ScreenRecording_01.mp4' &&
      octetMp4.mimeType === 'video/mp4' &&
      isDraftVideo(octetMp4) &&
      !isDraftImage(octetMp4),
    'extensionless video name with application/octet-stream appends .mp4 and repairs MIME to video/mp4',
  );

  // Android Photo Picker content:// URI without extension, fileName=null, mimeType=null, type='video'
  const androidContentVideo = normalizePickedGalleryAsset(
    {
      uri: 'content://media/picker/0/com.android.providers.media.photopicker/media/1000001',
      type: 'video',
      fileName: null,
      mimeType: null,
      duration: 64_200,
    },
    2,
  );
  check(
    androidContentVideo.fileName === 'video-3.mp4' &&
      androidContentVideo.mimeType === 'video/mp4' &&
      androidContentVideo.durationMs === 64_200 &&
      androidContentVideo.fileSize === undefined,
    'Android content:// video with no name/mime falls back cleanly to video-3.mp4 and video/mp4',
  );

  // MIME with codec parameters (e.g. video/mp4; codecs="avc1.42E01E")
  const codecVideo = normalizePickedGalleryAsset(
    {
      uri: 'blob:https://app.example/123',
      type: null,
      fileName: 'clip',
      mimeType: 'video/mp4; codecs="avc1.42E01E"',
      file: new Blob(['12345']),
    },
    0,
  );
  check(
    codecVideo.fileName === 'clip.mp4' &&
      codecVideo.mimeType === 'video/mp4' &&
      codecVideo.fileSize === 5 &&
      codecVideo.webFile instanceof Blob,
    'video MIME with codec params normalizes cleanly and falls back to Blob.size',
  );

  // Image normalization remains compatible
  const photo = normalizePickedGalleryAsset(
    {
      uri: 'file:///tmp/photo.HEIC',
      type: 'image',
      fileName: null,
      mimeType: undefined,
      fileSize: 2_000_000,
      width: 4032,
      height: 3024,
    },
    0,
  );
  check(
    photo.fileName === 'image-1.heic' &&
      photo.mimeType === 'image/heic' &&
      isDraftImage(photo) &&
      !isDraftVideo(photo),
    'image assets preserve image classification and extension-derived MIME',
  );
}

// ── 2. Video detection, MIME helpers & duration formatting ──────────────────
{
  check(isVideoMedia({ type: 'video' }) && isVideoMedia({ type: 'pairedVideo' }), 'type video/pairedVideo detected');
  check(isVideoMedia({ mimeType: 'video/quicktime' }) && isVideoMedia({ fileName: 'demo.MOV' }), 'video mime and .MOV extension detected');
  check(isVideoMedia({ uri: 'file:///a/b/clip.m4v?t=1#h' }), 'URI .m4v with query/hash detected');
  check(!isVideoMedia({ type: 'image', fileName: 'shot.jpg', mimeType: 'image/jpeg' }), 'regular JPEG is not video');
  check(videoMimeFromExt('.mov') === 'video/quicktime' && videoMimeFromExt('mp4') === 'video/mp4', 'videoMimeFromExt covers mov/mp4');
  check(videoExtFromMime('video/quicktime') === '.mov' && videoExtFromMime('video/mp4') === '.mp4', 'videoExtFromMime covers quicktime/mp4');
  check(extractMediaExt('file:///a/my%20clip.MOV?v=1') === '.mov', 'extractMediaExt decodes URI and strips query');
  check(mimeFromName('clip.mov') === 'video/quicktime' && mimeFromName('clip.m4v') === 'video/mp4' && mimeFromName('clip.3gp') === 'video/3gpp', 'attach-download mimeFromName supports mov/m4v/3gp');

  check(formatVideoDuration(undefined) === null && formatVideoDuration(0) === null && formatVideoDuration(-500) === null, 'invalid/zero duration → null');
  check(formatVideoDuration(400) === '0:01', 'sub-second video clamps to 0:01');
  check(formatVideoDuration(12_300) === '0:12', '12.3s → 0:12');
  check(formatVideoDuration(65_000) === '1:05', '65s → 1:05');
  check(formatVideoDuration(3_725_000) === '1:02:05', '3725s → 1:02:05');
}

// ── 3. Draft classification, compression skip & count labels ────────────────
{
  const vid = normalizePickedGalleryAsset(
    { uri: 'file:///v/a.mov', type: 'video', fileName: 'a.mov', mimeType: 'video/quicktime', fileSize: 6_000_000, duration: 9_000 },
    0,
  );
  const pic = normalizePickedGalleryAsset(
    { uri: 'file:///p/1.jpg', type: 'image', fileName: '1.jpg', mimeType: 'image/jpeg', fileSize: 1_000_000 },
    0,
  );
  const doc = { uri: 'file:///d/spec.pdf', fileName: 'spec.pdf', mimeType: 'application/pdf', fileSize: 500_000 };

  check(!isDraftImage(vid) && isDraftVideo(vid), 'video is never classified as draft image');
  // Even a misnamed file with video/* MIME must never fall into image rendering or image compression.
  check(!isDraftImage({ fileName: 'weird.jpg', mimeType: 'video/quicktime' }), 'video/* MIME overrides .jpg extension in isDraftImage');
  check(planCompression({ original: false, mimeType: vid.mimeType, fileName: vid.fileName, fileSize: vid.fileSize, width: 1920, height: 1080 }).kind === 'keep', 'videos bypass image compression');
  check(!willCompressBeforeUpload(vid, { original: false, platform: 'ios' }), 'videos are never marked compressible on iOS');

  const mixed = addToDraft([], [pic, vid, doc]);
  check(draftImageCount(mixed.next) === 1 && draftVideoCount(mixed.next) === 1, 'mixed draft counts 1 image and 1 video separately');
  check(draftCountLabel([vid]) === '1 个视频', 'video-only draft count label');
  check(draftCountLabel(mixed.next) === '1/9 张图片 · 1 个视频 · 1 个文件', 'mixed draft count label shows images, videos, and files');
}

// ── 4. Pre-upload size guard (12MB Hub cap + external storage cap) ──────────
{
  check(effectiveHubUploadMaxBytes(null) === MAX_UPLOAD_BYTES, 'default Hub upload cap is 12 MiB');
  check(effectiveHubUploadMaxBytes({ enabled: false, maxFileBytes: 100 * 1024 * 1024 }) === MAX_UPLOAD_BYTES, 'disabled external storage keeps 12 MiB cap');
  check(effectiveHubUploadMaxBytes({ enabled: true, maxFileBytes: 100 * 1024 * 1024 }) === 100 * 1024 * 1024, 'enabled external storage lifts upload cap to Hub maxFileBytes');
  check(effectiveHubUploadMaxBytes({ enabled: true, maxFileBytes: 5 * 1024 * 1024 }) === MAX_UPLOAD_BYTES, 'enabled external storage never lowers cap below 12 MiB');

  const okVideo = normalizePickedGalleryAsset(
    { uri: 'file:///v/ok.mp4', type: 'video', fileName: 'ok.mp4', mimeType: 'video/mp4', fileSize: 10 * 1024 * 1024 },
    0,
  );
  const bigVideo = normalizePickedGalleryAsset(
    { uri: 'file:///v/big.mov', type: 'video', fileName: 'big.mov', mimeType: 'video/quicktime', fileSize: 25 * 1024 * 1024 },
    1,
  );
  const bigCompressiblePhoto = normalizePickedGalleryAsset(
    { uri: 'file:///p/big.jpg', type: 'image', fileName: 'big.jpg', mimeType: 'image/jpeg', fileSize: 18 * 1024 * 1024 },
    2,
  );

  const willCompress = (item: typeof okVideo) => willCompressBeforeUpload(item, { original: false, platform: 'ios' });
  const underCap = checkPickedOversize([okVideo, bigCompressiblePhoto], MAX_UPLOAD_BYTES, willCompress);
  check(underCap.oversized.length === 0 && underCap.first === null, '10MB video + compressible photo pass pre-upload check on 12MB cap');

  const overDefault = checkPickedOversize([okVideo, bigVideo], MAX_UPLOAD_BYTES, willCompress);
  check(
    overDefault.oversized.length === 1 &&
      overDefault.first?.fileName === 'big.mov' &&
      overDefault.first?.sizeMb === '25.0MB' &&
      overDefault.first?.limitMb === 12 &&
      overDefault.first?.isVideo === true,
    '25MB .mov video triggers pre-upload size guard on 12MB Hub cap',
  );
  check(!!sendBlocker([bigVideo], willCompress, MAX_UPLOAD_BYTES)?.includes('big.mov'), 'sendBlocker blocks 25MB video on 12MB cap');

  const allowedOnExternal = checkPickedOversize([bigVideo], 100 * 1024 * 1024, willCompress);
  check(allowedOnExternal.oversized.length === 0, '25MB video passes when external storage cap is 100MB');
  check(sendBlocker([bigVideo], willCompress, 100 * 1024 * 1024) === null, 'sendBlocker allows 25MB video on 100MB external storage');

  // Bilingual copy check (zh + en)
  setLanguagePreference('zh');
  const zhMsg = t('chat.videoOversizeNotice', { name: 'big.mov', size: '25.0MB', limit: 12 });
  check(zhMsg.includes('big.mov') && zhMsg.includes('25.0MB') && zhMsg.includes('12MB'), 'zh video oversize notice interpolates name/size/limit');
  setLanguagePreference('en');
  const enMsg = t('chat.videoOversizeNotice', { name: 'big.mov', size: '25.0MB', limit: 12 });
  check(enMsg.includes('big.mov') && enMsg.includes('25.0MB') && enMsg.includes('12 MB'), 'en video oversize notice interpolates name/size/limit');
  check(t('chat.plusHint.album').toLowerCase().includes('video'), 'en album accessibility hint mentions videos');
  setLanguagePreference('system');
}

// ── 5. Source wiring contracts (CRLF-normalized for Windows CI) ─────────────
{
  const attach = readFileSync(new URL('./attach.ts', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const gallerySlice = attach.slice(attach.indexOf('export const pickGalleryMedia'));
  check(
    gallerySlice.includes("mediaTypes: ['images', 'videos']") &&
      gallerySlice.includes('allowsMultipleSelection: true') &&
      gallerySlice.includes('orderedSelection: true') &&
      gallerySlice.includes('videoExportPreset: ImagePicker.VideoExportPreset.Passthrough') &&
      gallerySlice.includes('shouldDownloadFromNetwork: true') &&
      gallerySlice.includes('normalizePickedGalleryAsset'),
    'pickGalleryMedia enables images+videos with iOS Passthrough + iCloud download + asset normalization',
  );
  check(gallerySlice.includes('FileSystem.getInfoAsync(item.uri)'), 'pickGalleryMedia probes native file size when picker omits fileSize');

  const draftTile = readFileSync(new URL('./DraftVideoTile.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  check(!/\bImage\b/.test(draftTile.slice(0, draftTile.indexOf('export interface'))) && !/<Image\s/.test(draftTile), 'DraftVideoTile never imports or renders <Image> on video URIs');
  check(draftTile.includes('formatVideoDuration') && draftTile.includes('formatFileSize') && draftTile.includes('chat.tooLargeMb'), 'DraftVideoTile renders duration, file size, and oversize tag');

  const chat = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  check(chat.includes('pickGalleryMedia(slots)') && chat.includes('<DraftVideoTile') && chat.includes('checkPickedOversize('), 'ChatScreen wires pickGalleryMedia, DraftVideoTile, and pre-upload size guard');
  check(chat.includes('VIDEO_EXT_RE.test(name'), 'ChatScreen isVideoLike matches video extensions even without explicit MIME');

  const dm = readFileSync(new URL('./DmChatScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  check(dm.includes('pickGalleryMedia(slots)') && dm.includes('<DraftVideoTile') && dm.includes('<AuthedVideo'), 'DmChatScreen wires pickGalleryMedia, DraftVideoTile, and AuthedVideo playback');

  const appJson = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  const picker = (appJson?.expo?.plugins ?? []).find((p: unknown) => Array.isArray(p) && p[0] === 'expo-image-picker');
  check(
    typeof picker?.[1]?.photosPermission === 'string' &&
      picker[1].photosPermission.includes('视频') &&
      typeof appJson?.expo?.ios?.infoPlist?.NSPhotoLibraryAddUsageDescription === 'string' &&
      appJson.expo.ios.infoPlist.NSPhotoLibraryAddUsageDescription.includes('视频'),
    'app.json iOS photo permissions clearly cover both images and videos',
  );
}

console.log(`media-picker-model: ${ck}/${ck} checks passed`);
