import { parseStudioTimestampMs, type StudioHandoffEntry } from './studio-hud-board-model';

type Entry = Pick<StudioHandoffEntry, 'id' | 'rawAt'>;
export interface FeedAnchor<T extends Entry> {
  rows: T[];
  seen: ReadonlySet<string>;
  unread: number;
}

// Keep the actual rows: neither a pixel delta nor a length delta is reliable
// for multiline handoffs, grouped previews or a full rolling window.
export function scrollFeed<T extends Entry>(anchor: FeedAnchor<T> | null, rows: T[], y: number) {
  if (y <= 12 || !rows.length) return null;
  return anchor ?? { rows, seen: new Set(rows.map(row => row.id)), unread: 0 };
}

export function updateFeed<T extends Entry>(anchor: FeedAnchor<T> | null, rows: T[]): FeedAnchor<T> | null {
  if (!anchor || !rows.length) return null;
  const latest = parseStudioTimestampMs(anchor.rows[0].rawAt) || 0;
  const seen = new Set(anchor.seen);
  for (const row of rows) {
    if ((parseStudioTimestampMs(row.rawAt) || 0) >= latest) seen.add(row.id);
  }
  const added = seen.size - anchor.seen.size;
  return added ? { ...anchor, seen, unread: anchor.unread + added } : anchor;
}
