import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';

let currentOs: 'web' | 'ios' | 'android' = 'web';
mock.module('react-native', () => ({
  Platform: {
    get OS() {
      return currentOs;
    },
  },
}));

const {
  CallVisionController,
  INITIAL_VISION_STATE,
  VISION_HARD_MAX_BYTES,
  VISION_MAX_WIDTH,
  captureCameraFrameFromVideo,
  computeDHashFromLuma,
  computeDHashFromRgba,
  dHashHammingDistance,
  estimateBase64Bytes,
  formatVisionBytes,
  hasSignificantVisualChange,
  isDesktopVisionAvailable,
  toHubVisionFrame,
  validateVisionFrame,
} = await import('./call-vision');
import { setLanguagePreference, t } from './i18n';
import './i18n-call';

// 1) Non-desktop platforms hide desktop vision entry points completely.
currentOs = 'web';
assert.equal(isDesktopVisionAvailable(true), true);
assert.equal(isDesktopVisionAvailable(false), false);
currentOs = 'ios';
assert.equal(isDesktopVisionAvailable(true), false);
currentOs = 'android';
assert.equal(isDesktopVisionAvailable(true), false);
currentOs = 'web';

// 2) dHash computation, Hamming distance and visual-change gating.
{
  const leftBright = new Uint8Array(72);
  const rightBright = new Uint8Array(72);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 9; x++) {
      leftBright[y * 9 + x] = 250 - x * 25;
      rightBright[y * 9 + x] = x * 25;
    }
  }
  const hLeft = computeDHashFromLuma(leftBright);
  const hRight = computeDHashFromLuma(rightBright);
  assert.equal(hLeft, 'ffffffffffffffff');
  assert.equal(hRight, '0000000000000000');
  assert.equal(dHashHammingDistance(hLeft, hLeft), 0);
  assert.equal(dHashHammingDistance(hLeft, hRight), 64);
  assert.equal(hasSignificantVisualChange(null, hLeft), true);
  assert.equal(hasSignificantVisualChange(hLeft, hLeft, 8), false);
  assert.equal(hasSignificantVisualChange(hLeft, hRight, 8), true);

  // RGBA downsampling matches horizontal gradient polarity.
  const w = 18;
  const h = 16;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const v = Math.round(((w - 1 - x) / (w - 1)) * 255);
      rgba[idx] = v;
      rgba[idx + 1] = v;
      rgba[idx + 2] = v;
      rgba[idx + 3] = 255;
    }
  }
  assert.equal(computeDHashFromRgba(rgba, w, h), 'ffffffffffffffff');
}

// 3) Frame size & dimension validation + Hub #4460 wire projection.
{
  const sampleB64 = Buffer.alloc(48 * 1024, 0xab).toString('base64');
  assert.equal(estimateBase64Bytes(sampleB64), 48 * 1024);
  assert.equal(formatVisionBytes(48 * 1024), '48 KB');

  const okFrame = {
    mime: 'image/webp' as const,
    data_base64: sampleB64,
    source: 'screen' as const,
    width: 1440,
    height: 900,
    bytes: 48 * 1024,
    dhash: '0123456789abcdef',
    capturedAt: 1700000000000,
  };
  assert.equal(validateVisionFrame(okFrame), true);
  assert.deepEqual(toHubVisionFrame(okFrame), {
    mime: 'image/webp',
    data_base64: sampleB64,
    source: 'screen',
    width: 1440,
    height: 900,
  });

  // Oversized width (> 1440) or oversized payload (> 120 KB) must fail validation.
  assert.equal(validateVisionFrame({ ...okFrame, width: VISION_MAX_WIDTH + 1 }), false);
  const tooBigB64 = Buffer.alloc(VISION_HARD_MAX_BYTES + 64, 0xcd).toString('base64');
  assert.equal(
    validateVisionFrame({ ...okFrame, data_base64: tooBigB64, bytes: VISION_HARD_MAX_BYTES + 64 }),
    false,
  );
}

// 4) Camera keyframe extraction steps down quality until <= maxBytes and computes dHash.
{
  const attemptedQualities: number[] = [];
  const smallPayload = Buffer.alloc(42 * 1024, 0x11).toString('base64');
  const hugePayload = Buffer.alloc(160 * 1024, 0x22).toString('base64');
  const hashPixels = new Uint8Array(9 * 8 * 4);
  for (let i = 0; i < 9 * 8; i++) {
    const x = i % 9;
    const v = 240 - x * 20;
    hashPixels[i * 4] = v;
    hashPixels[i * 4 + 1] = v;
    hashPixels[i * 4 + 2] = v;
    hashPixels[i * 4 + 3] = 255;
  }
  const fakeCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: () => {},
      getImageData: () => ({ data: hashPixels }),
    }),
    toDataURL: (type?: string, quality?: number) => {
      if (type === 'image/webp') {
        attemptedQualities.push(quality ?? 1);
        // Simulate first quality exceeding budget, second quality fitting in ~42 KB.
        return (quality ?? 1) > 0.7
          ? `data:image/webp;base64,${hugePayload}`
          : `data:image/webp;base64,${smallPayload}`;
      }
      return `data:image/jpeg;base64,${smallPayload}`;
    },
  };
  const camFrame = captureCameraFrameFromVideo(
    { videoWidth: 1920, videoHeight: 1080 },
    { createCanvas: () => fakeCanvas },
  );
  assert.ok(camFrame, 'camera frame extracted');
  assert.equal(camFrame.mime, 'image/webp');
  assert.equal(camFrame.source, 'camera');
  assert.equal(camFrame.width, 1280);
  assert.equal(camFrame.height, 720);
  assert.equal(camFrame.bytes, 42 * 1024);
  assert.equal(camFrame.dhash, 'ffffffffffffffff');
  assert.deepEqual(attemptedQualities, [0.78, 0.62]);
}

// 5) Privacy-hardened CallVisionController state machine:
//    - starts off by default;
//    - rejects non-user_tap triggers (no remote/auto activation);
//    - switches cleanly between screen and camera;
//    - releases 100% of MediaStreamTracks on stopAll / hangup / dispose, even during in-flight getUserMedia.
{
  let stopCount = 0;
  const makeFakeStream = () => {
    const track = {
      readyState: 'live',
      stop() {
        if (this.readyState !== 'ended') {
          this.readyState = 'ended';
          stopCount++;
        }
      },
      addEventListener: () => {},
    };
    return {
      getTracks: () => [track],
    } as unknown as MediaStream;
  };

  let captureCount = 0;
  let openSettingsKind: string | null = null;
  let denyScreen = false;
  let delayCameraResolve: ((s: MediaStream) => void) | null = null;
  const sampleB64 = Buffer.alloc(50 * 1024, 0x55).toString('base64');

  const ctrl = new CallVisionController({
    listSources: async () => ({
      supported: true,
      permission: denyScreen ? 'denied' : 'granted',
      sources: [
        { id: 'screen:1', kind: 'screen', title: 'Built-in Display', width: 2560, height: 1600, is_primary: true },
        { id: 'window:77', kind: 'window', title: 'VS Code', app_name: 'Code', width: 1440, height: 900 },
      ],
    }),
    captureScreen: async sourceId => {
      captureCount++;
      if (denyScreen) throw new Error('permission_denied:screen_recording');
      return {
        mime: 'image/jpeg',
        data_base64: sampleB64,
        source: sourceId.startsWith('window:') ? 'window' : 'screen',
        width: 1440,
        height: 900,
        bytes: 50 * 1024,
        dhash: '1122334455667788',
        capturedAt: Date.now(),
      };
    },
    openCameraStream: () => {
      if (delayCameraResolve) {
        return new Promise<MediaStream>(resolve => {
          delayCameraResolve = resolve;
        });
      }
      return Promise.resolve(makeFakeStream());
    },
    captureCamera: () => ({
      mime: 'image/webp',
      data_base64: sampleB64,
      source: 'camera',
      width: 1280,
      height: 720,
      bytes: 50 * 1024,
      dhash: 'aabbccddeeff0011',
      capturedAt: Date.now(),
    }),
    openPermissions: async kind => {
      openSettingsKind = kind;
    },
    previewIntervalMs: 0,
  });

  // Default state is strictly off.
  assert.deepEqual(ctrl.snapshot, INITIAL_VISION_STATE);
  assert.equal(await ctrl.captureCurrentFrame(), null, 'must never capture implicitly when off');

  // Hard privacy gate: non-user triggers are refused.
  assert.equal(await ctrl.openScreenPicker('remote_command' as never), false);
  assert.equal(await ctrl.toggleCamera('auto' as never), false);
  assert.equal(ctrl.snapshot.activeKind, null);

  // User opens picker and chooses a window.
  assert.equal(await ctrl.openScreenPicker('user_tap'), true);
  assert.equal(ctrl.snapshot.pickerOpen, true);
  assert.equal(ctrl.snapshot.sources.length, 2);
  assert.equal(await ctrl.selectScreenSource(ctrl.snapshot.sources[1], 'user_tap'), true);
  assert.equal(ctrl.snapshot.activeKind, 'window');
  assert.equal(ctrl.snapshot.sourceId, 'window:77');
  assert.equal(ctrl.snapshot.pipCollapsed, false);
  assert.ok(ctrl.snapshot.previewDataUrl?.startsWith('data:image/jpeg;base64,'));
  assert.equal(captureCount, 1);

  // Collapsing and expanding local PiP keeps sharing active with indicator visible.
  ctrl.setPipCollapsed(true);
  assert.equal(ctrl.snapshot.pipCollapsed, true);
  assert.equal(ctrl.snapshot.activeKind, 'window');

  // Switching to camera cleanly turns off screen sharing and opens camera stream.
  assert.equal(await ctrl.toggleCamera('user_tap'), true);
  assert.equal(ctrl.snapshot.activeKind, 'camera');
  assert.ok(ctrl.snapshot.cameraStream);
  assert.equal(ctrl.snapshot.previewDataUrl, null);
  assert.equal(stopCount, 0);

  // On-demand camera frame extraction works while camera is active.
  ctrl.attachCameraVideo({ videoWidth: 1280, videoHeight: 720 });
  const grabbed = await ctrl.captureCurrentFrame();
  assert.equal(grabbed?.source, 'camera');

  // Hangup / stopAll releases camera tracks synchronously (0 leftover active state).
  ctrl.stopAll();
  assert.equal(stopCount, 1);
  assert.equal(ctrl.snapshot.activeKind, null);
  assert.equal(ctrl.snapshot.cameraStream, null);
  assert.equal(ctrl.snapshot.previewDataUrl, null);

  // In-flight getUserMedia resolving AFTER hangup must immediately stop its orphan track!
  let resolveLate!: (s: MediaStream) => void;
  delayCameraResolve = () => {};
  const lateCtrl = new CallVisionController({
    listSources: async () => ({ supported: true, permission: 'granted', sources: [] }),
    captureScreen: async () => { throw new Error('unused'); },
    openCameraStream: () => new Promise<MediaStream>(resolve => { resolveLate = resolve; }),
    captureCamera: () => null,
    openPermissions: async () => {},
    previewIntervalMs: 0,
  });
  const pendingToggle = lateCtrl.toggleCamera('user_tap');
  lateCtrl.stopAll();
  resolveLate(makeFakeStream());
  assert.equal(await pendingToggle, false);
  assert.equal(stopCount, 2, 'orphan stream resolved after hangup is immediately stopped');
  assert.equal(lateCtrl.snapshot.activeKind, null);
  assert.equal(lateCtrl.snapshot.cameraStream, null);
  lateCtrl.dispose();

  // Screen permission denied surfaces friendly error and opens OS settings.
  denyScreen = true;
  assert.equal(await ctrl.openScreenPicker('user_tap'), true);
  assert.equal(ctrl.snapshot.error, 'screen_permission_denied');
  await ctrl.openPermissionSettings('screen');
  assert.equal(openSettingsKind, 'screen');
  ctrl.dispose();
  // After dispose, even user_tap cannot reactivate hardware.
  assert.equal(await ctrl.toggleCamera('user_tap'), false);
}

// 6) i18n coverage (zh + en) + macOS entitlements/Info.plist + Rust & UI wiring guards.
{
  for (const locale of ['zh', 'en'] as const) {
    setLanguagePreference(locale);
    for (const key of [
      'call.vision.shareScreen',
      'call.vision.cameraOn',
      'call.vision.stopNow',
      'call.vision.screenDenied',
      'call.vision.cameraDenied',
      'call.vision.openSettings',
    ]) {
      const val = t(key);
      assert.ok(val && val !== key, `${locale} missing translation for ${key}`);
    }
  }
  setLanguagePreference('zh');

  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const entitlements = read('../src-tauri/Entitlements.plist');
  assert.ok(entitlements.includes('com.apple.security.device.audio-input'), 'keeps existing audio-input entitlement');
  assert.ok(entitlements.includes('com.apple.security.device.camera'), 'adds macOS Hardened Runtime camera entitlement');

  const infoPlist = read('../src-tauri/Info.plist');
  assert.ok(infoPlist.includes('NSMicrophoneUsageDescription'), 'keeps existing microphone description');
  assert.ok(infoPlist.includes('NSCameraUsageDescription'), 'adds macOS NSCameraUsageDescription');
  assert.ok(infoPlist.includes('NSScreenCaptureUsageDescription'), 'adds macOS NSScreenCaptureUsageDescription');

  const libRs = read('../src-tauri/src/lib.rs');
  assert.ok(
    libRs.includes('mod call_vision;') &&
      libRs.includes('call_vision::vision_list_sources') &&
      libRs.includes('call_vision::vision_capture_frame') &&
      libRs.includes('call_vision::vision_open_permission_settings'),
    'src-tauri/src/lib.rs registers all 3 call_vision Tauri commands',
  );

  const agentCall = read('./AgentCall.tsx');
  assert.ok(
    agentCall.includes('isDesktopVisionAvailable(props.desktop)') &&
      agentCall.includes('visionRef.current?.stopAll()') &&
      agentCall.includes('visionRef.current?.dispose()') &&
      agentCall.includes("openScreenPicker('user_tap')") &&
      agentCall.includes("toggleCamera('user_tap')"),
    'AgentCall.tsx gates vision to desktop, requires user_tap, and releases handles on hangup/unmount',
  );
}

console.log('PASS #6638: desktop vision permissions, dHash/size gates, privacy state machine, track release & wiring');
