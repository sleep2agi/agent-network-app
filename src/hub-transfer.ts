// #7003 — Client API & pure validation/formatting helpers for Hub data export & import.
// Security: always sends Bearer token in Authorization header (never URL query), enforces <= 50 MiB client guard.
import type { HubConfig } from './api';
import { appFetch } from './app-fetch';
import { Sha256 } from './sha256';
import { canManageUsers, pickDefaultNetworkId, type AuthMe } from './user-admin';

export const HUB_TRANSFER_MAX_BYTES = 50 * 1024 * 1024;
export const HUB_TRANSFER_MIN_VERSION = '0.9.23';

export type HubImportMode = 'merge' | 'replace';

export type HubExportResult =
  | { ok: true; filename: string; sha256: string; bytes: Uint8Array; size: number }
  | { ok: false; code: 'unsupported' | 'forbidden' | 'network' | 'error'; status?: number; message?: string };

export type HubImportPreview = {
  ok: true;
  dryRun: true;
  mode: HubImportMode;
  summary: Record<string, number>;
  plan: Record<string, number>;
  conflicts: string[];
  warnings: string[];
  secretKeysToRefill: string[];
};

export type HubImportApplyResult = {
  ok: true;
  dryRun: false;
  mode: HubImportMode;
  imported: Record<string, number>;
  skipped: Record<string, number>;
  warnings: string[];
  secretKeysToRefill: string[];
};

export type HubImportError = {
  ok: false;
  code: 'empty' | 'too_large' | 'unsupported' | 'forbidden' | 'invalid_bundle' | 'network' | 'error';
  status?: number;
  message?: string;
};

export type HubImportOutcome = HubImportPreview | HubImportApplyResult | HubImportError;

export function canUseHubTransfer(me: AuthMe | null | undefined, networkId: string | undefined): boolean {
  const effectiveNet = networkId || pickDefaultNetworkId(me);
  return canManageUsers(me, effectiveNet);
}

export function validateHubBundleBytes(bytes: Uint8Array | null | undefined):
  | { ok: true; size: number }
  | { ok: false; code: 'empty' | 'too_large'; size: number } {
  const size = bytes?.byteLength ?? 0;
  if (size <= 0) return { ok: false, code: 'empty', size: 0 };
  if (size > HUB_TRANSFER_MAX_BYTES) return { ok: false, code: 'too_large', size };
  return { ok: true, size };
}

export function parseExportFilename(contentDisposition: string | null | undefined, networkId?: string): string {
  const raw = String(contentDisposition ?? '');
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\n]+)/i.exec(raw);
  if (star?.[1]) {
    try {
      const decoded = decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')).replace(/[\\/]/g, '_');
      if (decoded) return decoded;
    } catch { /* fall through */ }
  }
  const quoted = /filename\s*=\s*"([^"]+)"/i.exec(raw) ?? /filename\s*=\s*([^;\n]+)/i.exec(raw);
  if (quoted?.[1]) {
    const clean = quoted[1].trim().replace(/^"|"$/g, '').replace(/[\\/]/g, '_');
    if (clean) return clean;
  }
  const safeNet = (networkId || 'backup').replace(/[^a-zA-Z0-9._-]/g, '_');
  return `anet-hub-${safeNet}.anet-hub.json.gz`;
}

export function formatShortSha256(sha: string | null | undefined): string {
  const s = String(sha ?? '').trim();
  if (!s) return '';
  return s.length > 24 ? `${s.slice(0, 12)}…${s.slice(-8)}` : s;
}

export function formatTransferBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function isGzipBytes(bytes: Uint8Array, filename?: string): boolean {
  if (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) return true;
  return !!filename && /\.gz$/i.test(filename.trim());
}

function normalizeCountRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function normalizeStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) out.push(item.trim());
    else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const text = obj.key ?? obj.name ?? obj.message ?? obj.reason ?? obj.code;
      if (typeof text === 'string' && text.trim()) out.push(text.trim());
    }
  }
  return out;
}

async function readErrorMessage(res: Response): Promise<string | undefined> {
  try {
    const text = await res.text();
    if (!text) return undefined;
    try {
      const json = JSON.parse(text) as { error?: unknown; message?: unknown };
      const msg = json.message ?? json.error;
      if (typeof msg === 'string' && msg.trim()) return msg.trim().slice(0, 180);
    } catch { /* plain text */ }
    return text.trim().slice(0, 180);
  } catch { return undefined; }
}

const baseUrlOf = (serverUrl: string) => serverUrl.replace(/\/+$/, '');

export async function exportHubBundle(
  cfg: HubConfig,
  opts: { networkId?: string; includeTasks: boolean; gzip?: boolean; fetchImpl?: typeof fetch },
): Promise<HubExportResult> {
  const fetcher = opts.fetchImpl ?? appFetch;
  const networkId = opts.networkId ?? cfg.networkId;
  try {
    const res = await fetcher(`${baseUrlOf(cfg.serverUrl)}/api/hub/export`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(networkId ? { network_id: networkId } : {}),
        include_tasks: opts.includeTasks,
        gzip: opts.gzip ?? true,
      }),
    });
    if (res.status === 404 || res.status === 405 || res.status === 501) return { ok: false, code: 'unsupported', status: res.status };
    if (res.status === 401 || res.status === 403) return { ok: false, code: 'forbidden', status: res.status };
    if (!res.ok) return { ok: false, code: 'error', status: res.status, message: await readErrorMessage(res) };
    const bytes = new Uint8Array(await res.arrayBuffer());
    const filename = parseExportFilename(res.headers.get('content-disposition'), networkId);
    const headerSha = res.headers.get('x-anet-bundle-sha256')?.trim();
    const sha256 = headerSha || new Sha256().update(bytes).hex();
    return { ok: true, filename, sha256, bytes, size: bytes.byteLength };
  } catch (err: any) {
    return { ok: false, code: 'network', message: err?.message || String(err) };
  }
}

export async function importHubBundle(
  cfg: HubConfig,
  opts: { bytes: Uint8Array; filename?: string; dryRun: boolean; mode: HubImportMode; networkId?: string; fetchImpl?: typeof fetch },
): Promise<HubImportOutcome> {
  const valid = validateHubBundleBytes(opts.bytes);
  if (!valid.ok) return { ok: false, code: valid.code };
  const fetcher = opts.fetchImpl ?? appFetch;
  const networkId = opts.networkId ?? cfg.networkId;
  const qs = new URLSearchParams({ dry_run: opts.dryRun ? '1' : '0', mode: opts.mode });
  if (networkId) qs.set('network_id', networkId);
  try {
    const res = await fetcher(`${baseUrlOf(cfg.serverUrl)}/api/hub/import?${qs.toString()}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': isGzipBytes(opts.bytes, opts.filename) ? 'application/gzip' : 'application/json',
      },
      body: new Uint8Array(opts.bytes),
    });
    if (res.status === 404 || res.status === 405 || res.status === 501) return { ok: false, code: 'unsupported', status: res.status };
    if (res.status === 401 || res.status === 403) return { ok: false, code: 'forbidden', status: res.status };
    if (res.status === 413) return { ok: false, code: 'too_large', status: 413 };
    if (res.status === 400 || res.status === 422) return { ok: false, code: 'invalid_bundle', status: res.status, message: await readErrorMessage(res) };
    if (!res.ok) return { ok: false, code: 'error', status: res.status, message: await readErrorMessage(res) };
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const secretKeysToRefill = normalizeStringList(data.secret_keys_to_refill);
    const warnings = normalizeStringList(data.warnings);
    if (opts.dryRun) {
      return {
        ok: true,
        dryRun: true,
        mode: opts.mode,
        summary: normalizeCountRecord(data.summary),
        plan: normalizeCountRecord(data.plan),
        conflicts: normalizeStringList(data.conflicts),
        warnings,
        secretKeysToRefill,
      };
    }
    return {
      ok: true,
      dryRun: false,
      mode: opts.mode,
      imported: normalizeCountRecord(data.imported),
      skipped: normalizeCountRecord(data.skipped),
      warnings,
      secretKeysToRefill,
    };
  } catch (err: any) {
    return { ok: false, code: 'network', message: err?.message || String(err) };
  }
}
