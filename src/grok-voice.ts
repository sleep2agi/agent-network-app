// The Hub selects the revision. Neither a Provider label nor a credential
// response may direct the WebSocket to an arbitrary address.
export const GROK_HOST = 'api.grok.com';
export const GROK_MODEL = 'grok-voice-3.0';
export const isGrokModel = (value: unknown): value is string =>
  value === GROK_MODEL || value === 'grok-voice-latest';
export const isGrokSecret = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_.~-]{16,8192}$/.test(value);
