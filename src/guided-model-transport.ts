import { providerFetch } from './daemon-provider-management-api';

export const requestModel = (url: string, headers: Record<string, string>, body: string, signal: AbortSignal) =>
  providerFetch(url, { method: 'POST', headers, body, signal, credentials: 'omit', referrerPolicy: 'no-referrer' }, true);
