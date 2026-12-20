// #6147 (PR 2) — Unit tests for ImageAnnotatorModal helper logic, security color allowlist,
// draft image vs video isolation, in-place order-preserving replacement, no-op close guard,
// Web/Native export helpers, and ChatScreen / DmChatScreen wiring.
import { readFileSync } from 'node:fs';
import type { PickedImage } from './attach';
import {
  ANNOTATOR_COLORS,
  DEFAULT_ANNOTATOR_COLOR,
  beginStroke,
  clearAll,
  commitStroke,
  createAnnotatorState,
  moveStroke,
  setColor,
  setTool,
  undo,
  type Canvas2DLike,
} from './image-annotator-model';
import {
  buildNativeAnnotatedDraft,
  buildWebAnnotatedDraft,
  canAnnotateDraftItem,
  computeAnnotatorStageBox,
  exportAnnotatedImageWeb,
  isAllowedAnnotatorColor,
  replaceDraftAttachment,
  resolveAnnotatorKeyAction,
  sanitizeAnnotationItem,
  sanitizeAnnotations,
  sanitizeAnnotatorColor,
  shouldExportAnnotatedImage,
  shouldUseCrossOriginAnonymous,
  type WebCanvas2DLike,
} from './image-annotator-ui-model';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail?: unknown) => {
  total++;
  if (ok) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    console.error(`  ✗ ${name}`, detail ?? '');
  }
};

// ── 1. Security: strict ANNOTATOR_COLORS preset allowlist ──────────────────
console.log('\n1. Color allowlist security guard');
{
  for (const c of ANNOTATOR_COLORS) {
    ck(`allowlist accepts preset ${c}`, isAllowedAnnotatorColor(c) && sanitizeAnnotatorColor(c) === c);
  }
  ck('allowlist normalizes lowercase hex preset', isAllowedAnnotatorColor('#ef4444') && sanitizeAnnotatorColor(' #3b82f6 ') === '#3B82F6');
  const hostile = [
    '#123456',
    'red',
    'red" onload="alert(1)',
    'url(#evil)',
    'javascript:alert(1)',
    'rgb(255,0,0)',
    '',
    '   ',
    null,
    undefined,
  ];
  ck(
    'rejects arbitrary/injection color strings and falls back to DEFAULT_ANNOTATOR_COLOR',
    hostile.every(v => !isAllowedAnnotatorColor(v as any) && sanitizeAnnotatorColor(v as any) === DEFAULT_ANNOTATOR_COLOR),
  );

  // Even if model.setColor was given an arbitrary string, UI sanitization strips it.
  let st = createAnnotatorState();
  st = setColor(st, '#123456; background:url(javascript:1)');
  st = beginStroke(st, { x: 0.1, y: 0.1 });
  st = moveStroke(st, { x: 0.4, y: 0.4 });
  st = commitStroke(st);
  st = setTool(st, 'mosaic');
  st = beginStroke(st, { x: 0.5, y: 0.5 });
  st = commitStroke(st);

  const sanitized = sanitizeAnnotations(st.items);
  ck('sanitizeAnnotations coerces untrusted pen color to preset red', sanitized[0].tool === 'pen' && sanitized[0].color === DEFAULT_ANNOTATOR_COLOR);
  ck('sanitizeAnnotations leaves mosaic item intact', sanitized[1].tool === 'mosaic' && sanitized[1] === st.items[1]);
  const safePen = sanitizeAnnotationItem(sanitized[0]);
  ck('sanitizeAnnotationItem is idempotent on already-safe item', safePen === sanitized[0]);
}

// ── 2. Image vs video / file draft entry isolation (#6144 safety) ──────────
console.log('\n2. Draft image vs video/file edit-entry isolation');
{
  ck('allows PNG image draft', canAnnotateDraftItem({ fileName: 'shot.png', mimeType: 'image/png' }));
  ck('allows HEIC photo by extension', canAnnotateDraftItem({ fileName: 'IMG_1024.HEIC', mimeType: '' }));
  ck('blocks MP4 video draft (DraftVideoTile)', !canAnnotateDraftItem({ fileName: 'clip.mp4', mimeType: 'video/mp4' }));
  ck('blocks iOS QuickTime .mov draft', !canAnnotateDraftItem({ fileName: 'IMG_99.MOV', mimeType: 'video/quicktime' }));
  ck('blocks video MIME even with .jpg filename', !canAnnotateDraftItem({ fileName: 'tricky.jpg', mimeType: 'video/quicktime' }));
  ck('blocks video extension with octet-stream MIME', !canAnnotateDraftItem({ fileName: 'screen.mp4', mimeType: 'application/octet-stream' }));
  ck('blocks PDF document draft', !canAnnotateDraftItem({ fileName: 'spec.pdf', mimeType: 'application/pdf' }));
  ck('blocks null/undefined', !canAnnotateDraftItem(null) && !canAnnotateDraftItem(undefined));
}

// ── 3. In-place order-preserving draft replacement ─────────────────────────
console.log('\n3. In-place draft replacement & order preservation');
{
  const img1: PickedImage = { uri: 'blob:img-1', fileName: 'a.png', mimeType: 'image/png', fileSize: 100 };
  const vid1: PickedImage = { uri: 'file:///clip.mp4', fileName: 'clip.mp4', mimeType: 'video/mp4', fileSize: 5000, durationMs: 3200 };
  const img2: PickedImage = { uri: 'blob:img-2', fileName: 'b.jpg', mimeType: 'image/jpeg', fileSize: 200 };
  const pdf1: PickedImage = { uri: 'blob:doc-1', fileName: 'doc.pdf', mimeType: 'application/pdf', fileSize: 300 };
  const draft = [img1, vid1, img2, pdf1];

  const edited: PickedImage = { uri: 'blob:img-2-edited', fileName: 'annotated-b.png', mimeType: 'image/png', fileSize: 240 };
  const res = replaceDraftAttachment(draft, 'blob:img-2', edited);
  ck('keeps exact length and order of all siblings', res.next.length === 4 && res.next[0] === img1 && res.next[1] === vid1 && res.next[2] === edited && res.next[3] === pdf1);
  ck('returns replaced draft so caller can revoke old blob URL', res.replaced === img2);
  ck('does not mutate input draft array', draft[2] === img2);

  const miss = replaceDraftAttachment(draft, 'blob:missing', edited);
  ck('missing URI leaves draft unchanged and replaced=null', miss.replaced === null && miss.next.length === 4 && miss.next[2] === img2);
}

// ── 4. No-annotation Done closes without modifying original ────────────────
console.log('\n4. No-annotation Done guard');
{
  let st = createAnnotatorState();
  ck('fresh state does not export', !shouldExportAnnotatedImage(st));
  st = beginStroke(st, { x: 0.2, y: 0.2 });
  st = moveStroke(st, { x: 0.6, y: 0.6 });
  st = commitStroke(st);
  ck('state with committed stroke exports', shouldExportAnnotatedImage(st));
  st = undo(st);
  ck('state undone back to empty does not export', !shouldExportAnnotatedImage(st));
  st = beginStroke(st, { x: 0.2, y: 0.2 });
  st = commitStroke(st);
  st = clearAll(st);
  ck('cleared state does not export', !shouldExportAnnotatedImage(st));
}

// ── 5. Keyboard shortcuts & stage contain box ──────────────────────────────
console.log('\n5. Keyboard shortcuts & stage box');
{
  ck('Escape cancels', resolveAnnotatorKeyAction({ key: 'Escape' }) === 'cancel');
  ck('Ctrl+Z undoes', resolveAnnotatorKeyAction({ key: 'z', ctrlKey: true }) === 'undo');
  ck('Cmd+Z undoes', resolveAnnotatorKeyAction({ key: 'Z', metaKey: true }) === 'undo');
  ck('Ctrl+Shift+Z redoes', resolveAnnotatorKeyAction({ key: 'z', ctrlKey: true, shiftKey: true }) === 'redo');
  ck('Cmd+Shift+Z redoes', resolveAnnotatorKeyAction({ key: 'Z', metaKey: true, shiftKey: true }) === 'redo');
  ck('Ctrl+Y redoes', resolveAnnotatorKeyAction({ key: 'y', ctrlKey: true }) === 'redo');
  ck('plain z does nothing', resolveAnnotatorKeyAction({ key: 'z' }) === null);
  ck('stage box returns 0 rect when image dimensions unknown', computeAnnotatorStageBox({ width: 400, height: 600 }, null).width === 0);
  const box = computeAnnotatorStageBox({ width: 400, height: 400 }, { width: 800, height: 400 });
  ck('stage box computes centered contain letterbox rect', box.x === 0 && box.y === 100 && box.width === 400 && box.height === 200);
  ck('crossOrigin only enabled for http(s)', shouldUseCrossOriginAnonymous('https://hub.example.com/a.png') && !shouldUseCrossOriginAnonymous('blob:http://localhost/1') && !shouldUseCrossOriginAnonymous('data:image/png;base64,abc'));
}

// ── 6. Web <canvas> export & Native draft builders ─────────────────────────
console.log('\n6. Web <canvas> export & Native draft builders');
{
  const ops: string[] = [];
  const strokeStyles: unknown[] = [];
  const fakeCtx: WebCanvas2DLike = {
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    drawImage: (_img, dx, dy, dw, dh) => ops.push(`drawImage:${dx},${dy},${dw}x${dh}`),
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    beginPath: () => ops.push('beginPath'),
    closePath: () => ops.push('closePath'),
    moveTo: () => ops.push('moveTo'),
    lineTo: () => ops.push('lineTo'),
    quadraticCurveTo: () => ops.push('quad'),
    arc: () => ops.push('arc'),
    stroke: () => {
      strokeStyles.push(fakeCtx.strokeStyle);
      ops.push('stroke');
    },
    fill: () => ops.push('fill'),
    fillRect: () => ops.push('fillRect'),
    strokeRect: () => ops.push('strokeRect'),
  };

  let st = createAnnotatorState();
  st = setColor(st, 'evil-untrusted-color');
  st = beginStroke(st, { x: 0.1, y: 0.2 });
  st = moveStroke(st, { x: 0.8, y: 0.7 });
  st = commitStroke(st);

  const expectedBlob = new Blob(['png-bytes'], { type: 'image/png' });
  const exported = await exportAnnotatedImageWeb('blob:orig', st.items, 'screenshot.jpg', {
    loadImage: async () => ({ naturalWidth: 1600, naturalHeight: 900, source: 'fake-img' }),
    createCanvas: (w, h) => ({
      width: w,
      height: h,
      getContext: () => fakeCtx,
      toBlob: cb => cb(expectedBlob),
    }),
  });
  ck('Web export renders at natural resolution 1600x900', exported.width === 1600 && exported.height === 900 && ops[0] === 'drawImage:0,0,1600x900');
  ck('Web export sanitizes untrusted color before canvas stroke', strokeStyles.length === 1 && strokeStyles[0] === DEFAULT_ANNOTATOR_COLOR);
  ck('Web export builds annotated PNG filename', exported.fileName === 'annotated-screenshot.png' && exported.blob === expectedBlob);

  // Fallback path when canvas.toBlob returns null -> falls back to toDataURL.
  const fallbackExport = await exportAnnotatedImageWeb('blob:orig', st.items, 'photo.HEIC', {
    loadImage: async () => ({ naturalWidth: 640, naturalHeight: 480, source: 'fake-img' }),
    createCanvas: (w, h) => ({
      width: w,
      height: h,
      getContext: () => fakeCtx,
      toBlob: cb => cb(null),
      toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
    }),
  });
  ck('Web export falls back cleanly to toDataURL when toBlob returns null', fallbackExport.blob.type === 'image/png' && fallbackExport.blob.size > 0 && fallbackExport.fileName === 'annotated-photo.png');

  // Cropped Web export (#6435): slices out exact sub-rectangle (0.25..0.75 x 0.2..0.7 on 1600x1000 -> 800x500).
  const cropOps: string[] = [];
  const croppedExport = await exportAnnotatedImageWeb(
    'blob:orig',
    st.items,
    'foldable.png',
    {
      loadImage: async () => ({ naturalWidth: 1600, naturalHeight: 1000, source: 'fake-img' }),
      createCanvas: (w, h) => ({
        width: w,
        height: h,
        getContext: () => ({
          ...fakeCtx,
          drawImage: (_img: unknown, ...nums: number[]) => {
            cropOps.push(`draw:${nums.join(',')}`);
          },
        }),
        toBlob: cb => cb(expectedBlob),
      }),
    },
    { x: 0.25, y: 0.2, w: 0.5, h: 0.5 },
  );
  ck('Cropped Web export outputs exact 800x500 dimensions and slices sub-rect', croppedExport.width === 800 && croppedExport.height === 500 && cropOps.includes('draw:400,200,800,500,0,0,800,500'));
  const cropOnlyState = commitStroke(moveStroke(beginStroke(createAnnotatorState({ tool: 'crop' }), { x: 0, y: 0 }), { x: 0.25, y: 0.25 }));
  ck('shouldExportAnnotatedImage is true for crop-only edits without strokes', shouldExportAnnotatedImage(cropOnlyState));

  const orig: PickedImage = { uri: 'file:///orig.heic', fileName: 'IMG_1.HEIC', mimeType: 'image/heic', width: 1200, height: 800 };
  const webDraft = buildWebAnnotatedDraft(orig, expectedBlob, {
    width: 1600,
    height: 900,
    makeUrl: () => 'blob:annotated-1',
  });
  ck('buildWebAnnotatedDraft carries blob, png mime, filename, and dimensions', webDraft.uri === 'blob:annotated-1' && webDraft.fileName === 'annotated-IMG_1.png' && webDraft.mimeType === 'image/png' && webDraft.webFile === expectedBlob && webDraft.width === 1600 && webDraft.height === 900);

  const nativeDraft = buildNativeAnnotatedDraft(orig, 'file:///tmp/shot.png', { width: 1200, height: 800, fileSize: 43210 });
  ck('buildNativeAnnotatedDraft carries tmpfile URI, png mime, size, and no webFile', nativeDraft.uri === 'file:///tmp/shot.png' && nativeDraft.fileName === 'annotated-IMG_1.png' && nativeDraft.mimeType === 'image/png' && nativeDraft.fileSize === 43210 && nativeDraft.webFile === undefined);
}

// ── 7. Component & screen wiring invariants ────────────────────────────────
console.log('\n7. Component & screen wiring invariants');
{
  const modalSrc = readFileSync(new URL('./ImageAnnotatorModal.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const dmSrc = readFileSync(new URL('./DmChatScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

  const viewerSrc = readFileSync(new URL('./ImageViewer.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

  ck('ImageAnnotatorModal renders with react-native-svg (incl. Ellipse & crop overlay) and dynamic native export',
    modalSrc.includes("from 'react-native-svg'") && modalSrc.includes('<Ellipse') && modalSrc.includes('testID="annotator-crop-overlay"') && modalSrc.includes("import('react-native-view-shot')") && modalSrc.includes("import('expo-image-manipulator')"));
  ck('ImageAnnotatorModal enforces sanitizeAnnotatorColor on SVG rendering',
    modalSrc.includes('sanitizeAnnotatorColor(item.color)'));
  ck('ImageAnnotatorModal uses safe area, touchAction none, and letterbox hit check',
    modalSrc.includes("useModalSafePadding('fullScreen')") && modalSrc.includes("touchAction: 'none'") && modalSrc.includes('isPointInContainRect('));
  ck('ImageAnnotatorModal skips export when no annotations or crop were added',
    modalSrc.includes('!shouldExportAnnotatedImage(committed)'));
  ck('ImageViewer exposes prominent bottom edit button for editable draft images',
    viewerSrc.includes('testID="image-viewer-edit"') && viewerSrc.includes('current?.editable && onEdit'));
  ck('ChatScreen wires ImageAnnotatorModal, header & thumb edit entry, viewer edit handoff, order-preserving replace, and blob revoke',
    chatSrc.includes('<ImageAnnotatorModal') && chatSrc.includes('testID="composer-draft-edit"') && chatSrc.includes('testID="composer-draft-edit-btn"') && chatSrc.includes('editable: canAnnotateDraftItem(d)') && chatSrc.includes('canAnnotateDraftItem(item)') && chatSrc.includes('replaceDraftAttachment(') && chatSrc.includes('releaseClipboardAttachment(replaced)'));
  ck('DmChatScreen wires ImageAnnotatorModal, header & thumb edit entry, viewer edit handoff, order-preserving replace, and blob revoke',
    dmSrc.includes('<ImageAnnotatorModal') && dmSrc.includes('testID="dm-draft-edit"') && dmSrc.includes('testID="dm-draft-edit-btn"') && dmSrc.includes('editable: canAnnotateDraftItem(d)') && dmSrc.includes('canAnnotateDraftItem(item)') && dmSrc.includes('replaceDraftAttachment(') && dmSrc.includes('releaseClipboardAttachment(replaced)'));
}

console.log(`\nimage annotator UI: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
