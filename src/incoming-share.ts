import type { PickedImage } from './attach';
import { addToDraft, draftImageCount, MAX_DRAFT_IMAGES } from './image-draft';

type Payload = { text: string; files: PickedImage[] };
type Failure = { error: 'read' | 'count' | 'size' | 'images' };
export type ShareItem = { id: string } & (Payload | Failure | { loading: true });
export type ShareSource = {
  pendingId(): string | null;
  takeAsync(id: string): Promise<Payload | Failure | null>;
  discardAsync(id: string): Promise<void>;
};

// A single, account-scoped preview. Never send or pick a recipient based on an
// external intent. Drop stale reads after another share, cancellation or logout.
export function openShareInbox(source: ShareSource, update: (item: ShareItem | null) => void) {
  let current: ShareItem | null = null;
  let closed = false;
  const release = (id: string) => { void source.discardAsync(id).catch(() => {}); };
  const clear = () => {
    if (current && 'files' in current) release(current.id);
    current = null;
  };
  return {
    async receive() {
      if (closed) return;
      const id = source.pendingId();
      if (!id || id === current?.id) return;
      clear();
      current = { id, loading: true };
      update(current);
      const result = await source.takeAsync(id).catch(() => ({ error: 'read' } as const));
      if (closed || current?.id !== id) {
        if (result && 'files' in result) release(id);
        return;
      }
      if (result && 'files' in result && draftImageCount(result.files) > MAX_DRAFT_IMAGES) {
        release(id);
        current = { id, error: 'images' };
      } else {
        current = result ? { id, ...result } : null;
      }
      update(current);
    },
    cancel(id: string) {
      if (closed || current?.id !== id) return;
      clear();
      update(null);
    },
    claim(id: string): Payload | null {
      if (closed || current?.id !== id || !('files' in current)) return null;
      const payload = current;
      current = null;
      update(null);
      return payload;
    },
    close() {
      closed = true;
      clear();
    },
  };
}

export function fitsDraft(files: readonly PickedImage[], incoming: readonly PickedImage[]): boolean {
  return addToDraft(files, incoming).rejected.length === 0;
}

export function appendSharedText(draft: string, text: string): string {
  return !text.trim() ? draft : !draft || draft.endsWith('\n') ? draft + text : draft + '\n' + text;
}
