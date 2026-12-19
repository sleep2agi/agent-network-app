import { useEffect, useRef, useState } from 'react';
import { withDeadline } from './deadline';

type Job = 'plan' | 'create' | 'draft' | 'save' | 'send' | 'copy';
const known = new Set(['bad_response', 'unavailable', 'credentials', 'provider_changed', 'target_changed']);

export function useSetupJob() {
  const [busy, setBusy] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const ref = useRef<AbortController | null>(null);
  useEffect(() => () => { ref.current?.abort(); ref.current = null; }, []);
  function cancel() {
    ref.current?.abort();
    ref.current = null;
    setBusy(null);
  }
  async function run<T>(kind: Job, action: (signal: AbortSignal) => Promise<T>, done: (value: T) => void) {
    if (ref.current) return;
    const ctrl = new AbortController();
    ref.current = ctrl;
    setBusy(kind);
    setError('');
    try {
      const result = await withDeadline(action(ctrl.signal).then(value => ({ value } as const)),
        kind === 'draft' ? 180000 : kind === 'plan' ? 60000 : 45000, () => { ctrl.abort(); return null; });
      if (ctrl !== ref.current) return;
      if (result) done(result.value);
      else setError(kind === 'plan' || kind === 'draft' ? 'timeout' : kind);
    } catch (e) {
      if (ctrl === ref.current) setError(e instanceof Error && known.has(e.message) ? e.message
        : kind === 'plan' || kind === 'draft' ? 'unavailable' : kind);
    } finally {
      if (ctrl === ref.current) { ref.current = null; setBusy(null); }
    }
  }
  return { busy, error, setError, cancel, run };
}
