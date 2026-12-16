// Dashboard's screen catalog is versioned. Resolve only the frame visible at
// the server's display time, regardless of event arrival order or client TZ.
import type { StudioExternalEvent } from './studio-model';

export function studioWallTime(value: string): number {
  const wall = /^(\d{4}-\d\d-\d\d)[ T](\d\d)(:\d\d(?::\d\d(?:\.\d+)?)?)?$/.exec(value);
  return Date.parse(wall ? wall[1] + 'T' + wall[2] + (wall[3] || ':00') + '+08:00' : value);
}

export function currentStudioFrames(screens: unknown[], display?: string) {
  if (!display || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)?$/.test(display)) return null;
  const cutoff = studioWallTime(display);
  if (!Number.isFinite(cutoff)) return null;
  const frames = new Map<string, { screen: string; commit: string; display: string; at: number }>();
  for (const item of screens) {
    if (!item || typeof item !== 'object') continue;
    const { screen, revisions } = item as Record<string, unknown>;
    if (typeof screen !== 'string' || !screen.trim() || !Array.isArray(revisions)) continue;
    for (const rev of revisions) {
      if (typeof rev?.commit !== 'string' || !/^[a-f0-9]{7,40}$/i.test(rev.commit) || typeof rev.ts !== 'string') continue;
      const at = studioWallTime(rev.ts);
      if (at <= cutoff && at >= (frames.get(screen)?.at ?? -Infinity)) {
        frames.set(screen, { screen, commit: rev.commit, display, at });
      }
    }
  }
  return [...frames.values()].sort((a, b) => b.at - a.at);
}

export function mergeStudioEvents(previous: StudioExternalEvent[] = [], next: StudioExternalEvent[] = []) {
  const merged = new Map(previous.map(event => [event.id, event]));
  for (const event of next) merged.set(event.id, event);
  return [...merged.values()].slice(-500);
}

function eventList(data: unknown, name?: string, id?: string): unknown[] {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  const record = data as Record<string, unknown>;
  if (Array.isArray(record.events)) return record.events;
  if (name === 'ping' || name === 'heartbeat') return [];
  const type = record.type || record.event_type || record.kind || record.action || name;
  if (!type || type === 'ping' || type === 'heartbeat') return [];
  return [{ ...record, type, id: record.id ?? id }];
}

function parseChunk(block: string): unknown[] {
  let name: string | undefined;
  let id: string | undefined;
  const lines: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('data:')) lines.push(line.slice(5).trimStart());
    if (line.startsWith('event:')) name = line.slice(6).trim();
    if (line.startsWith('id:')) id = line.slice(3).trim();
  }
  if (!lines.length) return [];
  try {
    return eventList(JSON.parse(lines.join('\n')), name, id);
  } catch {
    return [];
  }
}

// A snapshot consumer gets the first available batch without waiting for
// EOF on a persistent SSE connection. A mounted view also gets later batches
// until its poll is replaced or its network/department changes.
export async function readStudioEvents(
  response: Response, signal: AbortSignal, onLater?: (items: unknown[]) => void,
): Promise<unknown[]> {
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
    return eventList(await response.json());
  }
  const reader = response.body?.getReader();
  if (!reader) return [];
  const cancel = () => { void reader.cancel().catch(() => {}); };
  if (signal.aborted) { cancel(); return []; }
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder();
  const pump = async (deliver: (batch: unknown[]) => void) => {
    let buffer = '';
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done || signal.aborted) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      if (buffer.length > 512_000) break;
      const events = blocks.flatMap(parseChunk);
      if (events.length) deliver(events);
    }
  };
  return new Promise(resolve => {
    let initial = true;
    const firstBatch = (batch: unknown[]) => {
      if (!initial) return;
      initial = false;
      clearTimeout(timer);
      resolve(batch);
      if (!onLater) cancel();
    };
    const timer = setTimeout(() => firstBatch([]), 350);
    void pump(batch => initial ? firstBatch(batch) : onLater?.(batch))
      .catch(() => { /* Keep the snapshot when the optional stream disconnects. */ })
      .finally(() => {
        signal.removeEventListener('abort', cancel);
        firstBatch([]);
        cancel();
      });
  });
}

export type StudioDocument =
  | { kind: 'ok'; html: string }
  | { kind: 'unauthorized' | 'unavailable' };

const framePolicy = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\">";

// The Hub proxy returns the actual commit for page-at. A successful login
// redirect or an older document must never get a green live indicator.
export async function readStudioDocument(response: Response, expected: string): Promise<StudioDocument> {
  if (response.status === 401 || response.status === 403) return { kind: 'unauthorized' };
  const hash = response.headers.get('X-Page-Commit');
  if (!response.ok || response.redirected || !/^text\/html(?:;|$)/i.test(response.headers.get('Content-Type') || '') ||
      !hash || !/^[a-f0-9]{7,40}$/i.test(hash) || !/^[a-f0-9]{7,40}$/i.test(expected) ||
      !(expected.toLowerCase().startsWith(hash.toLowerCase()) || hash.toLowerCase().startsWith(expected.toLowerCase()))) {
    return { kind: 'unavailable' };
  }
  const html = await response.text();
  return html.trim() ? { kind: 'ok', html: framePolicy + html } : { kind: 'unavailable' };
}
