import { readFileSync } from 'node:fs';
import {
  isPdfFile,
  isPdfPreviewable,
  isTextPreviewable,
  PDF_PREVIEW_MAX_BYTES,
  validatePdfBytes,
} from './attachment-file-model';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean) => {
  total++;
  if (ok) { passed++; console.log('✅', name); }
  else { console.error('❌', name); }
};

ck('isPdfFile matches .pdf extension and application/pdf MIME',
  isPdfFile('paper.pdf')
  && isPdfFile('REPORT.PDF')
  && isPdfFile('blob', 'application/pdf')
  && isPdfFile('blob', 'application/pdf; charset=binary')
  && !isPdfFile('readme.md', 'text/markdown')
  && !isPdfFile('archive.zip', 'application/zip'));

ck('isPdfPreviewable respects 20 MB cap and leaves isTextPreviewable untouched',
  isPdfPreviewable('paper.pdf', 'application/pdf', 5 * 1024 * 1024)
  && isPdfPreviewable('paper.pdf')
  && !isPdfPreviewable('huge.pdf', 'application/pdf', PDF_PREVIEW_MAX_BYTES + 1)
  && !isTextPreviewable('paper.pdf', 'application/pdf'));

const enc = (s: string) => new TextEncoder().encode(s);
ck('validatePdfBytes accepts valid %PDF- header (including leading bytes)',
  validatePdfBytes(enc('%PDF-1.7\n1 0 obj')).ok
  && validatePdfBytes(enc('\r\n%PDF-2.0\n')).ok);

const badPdf = validatePdfBytes(enc('{"error":"not found"}'));
ck('validatePdfBytes rejects non-PDF payload', !badPdf.ok && badPdf.reason === 'invalid_pdf');

const oversized = validatePdfBytes(new Uint8Array(PDF_PREVIEW_MAX_BYTES + 1));
ck('validatePdfBytes rejects oversized buffer', !oversized.ok && oversized.reason === 'too_large');

const nativeStub = readFileSync(new URL('./AttachmentPdfPreview.tsx', import.meta.url), 'utf8');
ck('native AttachmentPdfPreview stub never imports pdfjs-dist (0 KB mobile impact)',
  !/^\s*import\b.*pdfjs-dist/m.test(nativeStub) && !/import\s*\(\s*['"]pdfjs-dist/.test(nativeStub));

const webViewer = readFileSync(new URL('./AttachmentPdfPreview.web.tsx', import.meta.url), 'utf8');
ck('web AttachmentPdfPreview lazy-imports pdfjs-dist and cleans up document on unmount',
  webViewer.includes("import('pdfjs-dist/legacy/build/pdf.mjs'")
  && webViewer.includes('doc.destroy()')
  && webViewer.includes('validatePdfBytes'));

const desktop = readFileSync(new URL('./AttachmentFileDesktop.tsx', import.meta.url), 'utf8');
ck('desktop/web card mounts AttachmentPdfPreview for PDF files',
  desktop.includes('isPdfPreviewable(name, mime, size)') && desktop.includes('<AttachmentPdfPreview'));

const native = readFileSync(new URL('./AuthedThumb.tsx', import.meta.url), 'utf8');
ck('mobile native card opens PDF via Android ACTION_VIEW and iOS UTI com.adobe.pdf',
  native.includes("'android.intent.action.VIEW'")
  && native.includes("type: 'application/pdf'")
  && native.includes('flags: 1')
  && native.includes("UTI: 'com.adobe.pdf'")
  && native.includes('isPdfPreviewable(name, mime, size)'));

console.log(`attachment-pdf-preview: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
