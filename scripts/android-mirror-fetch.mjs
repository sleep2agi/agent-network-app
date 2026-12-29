// Transport retries only: identity conflicts are validated by callers and never retried.
export const DEFAULT_MIRROR_TIMEOUT_MS = 120_000;
export const APK_MIRROR_TIMEOUT_MS = 600_000;

export function mirrorFetch({
  fetchImpl = fetch,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
  timeoutMs = DEFAULT_MIRROR_TIMEOUT_MS,
  signalFactory = ms => AbortSignal.timeout(ms),
} = {}) {
  return async (url, options = {}) => {
    const { timeoutMs: reqTimeoutMs, ...fetchOptions } = options;
    const effectiveTimeoutMs = Number.isFinite(reqTimeoutMs) && reqTimeoutMs > 0 ? reqTimeoutMs : timeoutMs;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await fetchImpl(url, {
          ...fetchOptions,
          headers: { ...fetchOptions.headers, 'Cache-Control': 'no-cache' },
          signal: fetchOptions.signal ?? signalFactory(effectiveTimeoutMs),
        });
        if (response.ok || response.status === 404) return response;
        await response.body?.cancel();
      } catch {
        // A transient fetch/timeout failure is distinct from a source mismatch.
      }
      if (attempt < 2) await wait(2000);
    }
    throw new Error('读不到安卓发布记录（镜像暂时不可用），不是提交冲突，请重跑');
  };
}
