// Native (iOS / Android) stub for AttachmentPdfPreview.
// Mobile previews PDFs directly via system native viewers (Android ACTION_VIEW / iOS QuickLook),
// so native bundles never import `pdfjs-dist` (0 KB mobile package size impact).
import type { LocalNodeFileRef } from './local-node-attachments';

export interface AttachmentPdfPreviewProps {
  url: string;
  token: string;
  name: string;
  localFile?: LocalNodeFileRef;
  onClose: () => void;
}

export default function AttachmentPdfPreview(_props: AttachmentPdfPreviewProps) {
  return null;
}
