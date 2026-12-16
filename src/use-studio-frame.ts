import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import type { StudioExternalPageRef } from './studio-model';
import type { StudioDocument } from './studio-live-feed';

type FrameState = 'loading' | 'loaded' | 'error';

// A protected screen is fetched through the adapter on the host side. The
// untrusted sandbox receives document bytes only. Keep the older plain URL
// path for adapters that explicitly provide a same-origin public preview.
export function useStudioFrame(page: StudioExternalPageRef | null, safeUrl: string | null, visible = true) {
  const [nonce, setNonce] = useState(0);
  const [document, setDocument] = useState<{ key: string; result: StudioDocument } | null>(null);
  const [frame, setFrame] = useState<{ key: string; status: FrameState } | null>(null);
  const load = page?.loadDocument;
  // A clock tick alone doesn't change the screen. Preserve the DOM while
  // revalidating the same commit, but never share it across scopes.
  const identity = load ? safeUrl?.replace(/&ts=[^&]*/, '') : safeUrl;
  const key = JSON.stringify([identity, page?.updatedAt, page?.latestCommit, nonce, visible]);

  useEffect(() => {
    if (!visible || !safeUrl || !load || Platform.OS !== 'web') {
      setDocument(null);
      return;
    }
    const ctrl = new AbortController();
    const timeout = setTimeout(() => ctrl.abort(), 12_000);
    let active = true;
    void load(ctrl.signal)
      .catch((): StudioDocument => ({ kind: 'unavailable' }))
      .then(result => {
        if (!active) return;
        setFrame(prev => result.kind === 'ok' && prev?.status === 'loaded' ? prev : null);
        setDocument({ key, result });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      active = false;
      clearTimeout(timeout);
      ctrl.abort();
    };
  }, [key, load, visible, safeUrl]);

  const result = document?.key === key ? document.result : null;
  const failed = load && result && result.kind !== 'ok';
  const frameState: FrameState = !safeUrl || failed ? 'error' : frame?.key === key ? frame.status : 'loading';
  const source = !load ? { src: safeUrl ?? undefined }
    : result?.kind === 'ok' ? { srcDoc: result.html } : null;
  return {
    frameState, denied: result?.kind === 'unauthorized',
    key, source, retry: () => setNonce(n => n + 1),
    onLoad: () => setFrame({ key, status: 'loaded' }),
    onError: () => setFrame({ key, status: 'error' }),
  };
}
