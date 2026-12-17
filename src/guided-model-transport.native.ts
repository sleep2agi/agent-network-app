// Native RN's global fetch can follow a credential-bearing cross-host redirect.
import { fetch } from 'expo/fetch';

export const requestModel = (url: string, headers: Record<string, string>, body: string, signal: AbortSignal) =>
  fetch(url, { method: 'POST', headers, body, signal, credentials: 'omit', redirect: 'error' });
