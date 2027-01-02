// Web / Tauri Desktop / HarmonyOS Web in-app PDF preview modal.
// Lazy-loads `pdfjs-dist` only when the user opens a PDF (zero startup cost, 0 KB on iOS/Android).
// Renders page-by-page onto a HiDPI canvas via in-bundle worker handoff so it works consistently
// across Chrome, Safari, Windows WebView2, macOS WKWebView, Linux WebKitGTK, and HarmonyOS WebView.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { appFetch } from './app-fetch';
import { downloadAuthedBytes } from './desktop-download';
import { readLocalNodeBinary, type LocalNodeFileRef } from './local-node-attachments';
import { PDF_PREVIEW_MAX_BYTES, validatePdfBytes } from './attachment-file-model';
import { colors, onThemeChange, radius } from './theme';
import { useTranslation } from './i18n-react';
import { useModalSafePadding } from './safe-area-runtime';
import './i18n-chat';

export interface AttachmentPdfPreviewProps {
  url: string;
  token: string;
  name: string;
  localFile?: LocalNodeFileRef;
  onClose: () => void;
}

type PdfDocHandle = {
  numPages: number;
  getPage(pageNumber: number): Promise<{
    getViewport(opts: { scale: number }): { width: number; height: number };
    render(opts: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
      transform?: number[];
    }): { promise: Promise<void>; cancel?: () => void };
  }>;
  destroy(): Promise<void> | void;
};

let pdfjsPromise: Promise<{ getDocument: (src: { data: Uint8Array }) => { promise: Promise<PdfDocHandle> } }> | null = null;

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs' as string),
      import('pdfjs-dist/legacy/build/pdf.worker.mjs' as string),
    ]).then(([pdfjs, worker]) => {
      (globalThis as Record<string, unknown>).pdfjsWorker = worker;
      return pdfjs as { getDocument: (src: { data: Uint8Array }) => { promise: Promise<PdfDocHandle> } };
    }).catch(err => {
      pdfjsPromise = null;
      throw err;
    });
  }
  return pdfjsPromise;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.25;

export default function AttachmentPdfPreview({ url, token, name, localFile, onClose }: AttachmentPdfPreviewProps) {
  const { t } = useTranslation();
  const safe = useModalSafePadding('overlay');
  const [state, setState] = useState<
    | { kind: 'loading' }
    | { kind: 'ready'; numPages: number }
    | { kind: 'error'; message: string }
  >({ kind: 'loading' });
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1.25);
  const [rendering, setRendering] = useState(false);
  const docRef = useRef<PdfDocHandle | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let live = true;
    setState({ kind: 'loading' });
    setPage(1);

    const loadBytes = async (): Promise<Uint8Array> => {
      if (localFile) {
        const direct = await readLocalNodeBinary(localFile.cfg, localFile.nodeId, localFile.relPath, PDF_PREVIEW_MAX_BYTES);
        if (direct.matched) {
          if (direct.ok) return direct.bytes;
          if (!url || direct.exists) throw new Error(direct.message);
        }
      }
      return downloadAuthedBytes(appFetch, url, token);
    };

    void (async () => {
      try {
        const bytes = await loadBytes();
        if (!live) return;
        const checked = validatePdfBytes(bytes);
        if (!checked.ok) {
          setState({
            kind: 'error',
            message: t(checked.reason === 'too_large' ? 'chat.file.pdfTooLarge' : 'chat.file.pdfInvalid'),
          });
          return;
        }
        const pdfjs = await loadPdfJs();
        if (!live) return;
        const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
        if (!live) {
          void Promise.resolve(doc.destroy()).catch(() => {});
          return;
        }
        docRef.current = doc;
        setState({ kind: 'ready', numPages: Math.max(1, doc.numPages) });
      } catch (error) {
        if (live) {
          setState({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      }
    })();

    return () => {
      live = false;
      const doc = docRef.current;
      docRef.current = null;
      if (doc) void Promise.resolve(doc.destroy()).catch(() => {});
    };
  }, [url, token, localFile?.nodeId, localFile?.relPath]);

  useEffect(() => {
    if (state.kind !== 'ready') return;
    const doc = docRef.current;
    const host = canvasHostRef.current;
    if (!doc || !host || typeof document === 'undefined') return;
    let cancelled = false;
    let activeTask: { cancel?: () => void } | null = null;
    setRendering(true);

    void (async () => {
      try {
        const pdfPage = await doc.getPage(page);
        if (cancelled) return;
        const viewport = pdfPage.getViewport({ scale });
        const dpr = Math.min(typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1, 2);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        canvas.style.display = 'block';
        canvas.style.backgroundColor = '#ffffff';
        canvas.style.boxShadow = '0 2px 12px rgba(0,0,0,0.18)';
        canvas.style.borderRadius = '4px';
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');
        const renderTask = pdfPage.render({
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        activeTask = renderTask;
        await renderTask.promise;
        if (cancelled) return;
        host.innerHTML = '';
        host.appendChild(canvas);
      } catch (error) {
        if (!cancelled && (error as { name?: string })?.name !== 'RenderingCancelledException') {
          setState({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      try { activeTask?.cancel?.(); } catch { /* ignore cancel error */ }
    };
  }, [state.kind, page, scale]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      else if (e.key === 'ArrowLeft' && state.kind === 'ready') { setPage(p => Math.max(1, p - 1)); }
      else if (e.key === 'ArrowRight' && state.kind === 'ready') { setPage(p => Math.min(state.numPages, p + 1)); }
      else if (e.key === '+' || e.key === '=') { setScale(s => Math.min(MAX_SCALE, +(s + SCALE_STEP).toFixed(2))); }
      else if (e.key === '-') { setScale(s => Math.max(MIN_SCALE, +(s - SCALE_STEP).toFixed(2))); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, state]);

  return (
    <Modal transparent animationType="fade" visible onRequestClose={onClose}>
      <Pressable
        style={[
          styles.backdrop,
          {
            paddingTop: safe.paddingTop + 16,
            paddingBottom: safe.paddingBottom + 16,
            paddingLeft: safe.paddingLeft + 16,
            paddingRight: safe.paddingRight + 16,
          },
        ]}
        onPress={onClose}
        accessibilityLabel={t('chat.file.previewClose')}
      >
        <Pressable style={styles.sheet} onPress={() => {}} testID="attachment-pdf-preview">
          <View style={styles.header}>
            <Text style={styles.title} numberOfLines={1} testID="attachment-pdf-preview-name">{name}</Text>
            {state.kind === 'ready' ? (
              <View style={styles.controls}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('chat.file.pdfPrevPage')}
                  testID="attachment-pdf-prev"
                  disabled={page <= 1}
                  onPress={() => setPage(p => Math.max(1, p - 1))}
                  style={[styles.ctrlBtn, page <= 1 && styles.ctrlDisabled]}
                >
                  <Ionicons name="chevron-back" size={16} color={colors.text} />
                </Pressable>
                <Text style={styles.pageText} testID="attachment-pdf-page">
                  {t('chat.file.pdfPageLabel', { page, total: state.numPages })}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('chat.file.pdfNextPage')}
                  testID="attachment-pdf-next"
                  disabled={page >= state.numPages}
                  onPress={() => setPage(p => Math.min(state.numPages, p + 1))}
                  style={[styles.ctrlBtn, page >= state.numPages && styles.ctrlDisabled]}
                >
                  <Ionicons name="chevron-forward" size={16} color={colors.text} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('chat.file.pdfZoomOut')}
                  testID="attachment-pdf-zoom-out"
                  disabled={scale <= MIN_SCALE}
                  onPress={() => setScale(s => Math.max(MIN_SCALE, +(s - SCALE_STEP).toFixed(2)))}
                  style={[styles.ctrlBtn, scale <= MIN_SCALE && styles.ctrlDisabled]}
                >
                  <Text style={styles.ctrlLabel}>−</Text>
                </Pressable>
                <Text style={styles.zoomText} testID="attachment-pdf-zoom">{Math.round(scale * 100)}%</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('chat.file.pdfZoomIn')}
                  testID="attachment-pdf-zoom-in"
                  disabled={scale >= MAX_SCALE}
                  onPress={() => setScale(s => Math.min(MAX_SCALE, +(s + SCALE_STEP).toFixed(2)))}
                  style={[styles.ctrlBtn, scale >= MAX_SCALE && styles.ctrlDisabled]}
                >
                  <Text style={styles.ctrlLabel}>+</Text>
                </Pressable>
              </View>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.file.previewClose')}
              testID="attachment-pdf-preview-close"
              onPress={onClose}
              hitSlop={8}
            >
              <Ionicons name="close" size={20} color={colors.textMuted} />
            </Pressable>
          </View>
          {state.kind === 'loading' ? (
            <View style={styles.center}><ActivityIndicator color={colors.textMuted} /></View>
          ) : state.kind === 'error' ? (
            <Text style={styles.error} testID="attachment-pdf-preview-error">
              {t('chat.file.previewFailed', { error: state.message })}
            </Text>
          ) : (
            <ScrollView style={styles.body} contentContainerStyle={styles.canvasWrap}>
              {rendering ? <ActivityIndicator size="small" color={colors.textMuted} style={styles.renderSpinner} /> : null}
              <div ref={canvasHostRef} style={{ display: 'flex', justifyContent: 'center' }} />
            </ScrollView>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = () => StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#00000066', alignItems: 'center', justifyContent: 'center', padding: 16 },
  sheet: { width: '100%', maxWidth: 960, height: '90%', borderRadius: radius.surface, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  title: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.text },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  ctrlBtn: { width: 28, height: 28, borderRadius: radius.control, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  ctrlDisabled: { opacity: 0.35 },
  ctrlLabel: { fontSize: 15, fontWeight: '600', color: colors.text, lineHeight: 18 },
  pageText: { fontSize: 12, color: colors.textSecondary, minWidth: 74, textAlign: 'center' },
  zoomText: { fontSize: 12, color: colors.textSecondary, minWidth: 40, textAlign: 'center' },
  body: { flex: 1, backgroundColor: colors.subtleFill },
  canvasWrap: { padding: 16, alignItems: 'center', minHeight: '100%' },
  renderSpinner: { marginBottom: 8 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  error: { padding: 16, color: colors.failed, fontSize: 13 },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
