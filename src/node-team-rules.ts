// #4936 — Node `team_rules` status formatting (Hub `/api/status` four columns:
// `team_rules_status`, `team_rules_reason`, `team_rules_at`, `team_rules_revision`).
//
// `ANET_TEAM_RULES=1` is off by default, so all four columns being null/blank is the
// expected disabled state — render an explicit bilingual "Disabled" hint rather than
// leaving a blank/empty cell that operators mistake for a failed push or incomplete load.
//
// Pure module — zero react-native imports.

import type { Session } from './api';
import { registerTranslations, t } from './i18n';
import type { NodeDirectStorageTone } from './node-direct-storage';
import { parseHubTime } from './time';

registerTranslations({
  'nodeTeamRules.label': ['团队规则注入', 'Team rules injection'],
  'nodeTeamRules.disabled': ['未启用（团队规则自动注入默认关闭）', 'Disabled (auto team-rules injection is off by default)'],
  'nodeTeamRules.status.applied': ['已生效', 'Applied'],
  'nodeTeamRules.status.current': ['已生效', 'Up to date'],
  'nodeTeamRules.status.ok': ['已生效', 'Applied'],
  'nodeTeamRules.status.synced': ['已生效', 'Synced'],
  'nodeTeamRules.status.outdated': ['待更新', 'Outdated'],
  'nodeTeamRules.status.skipped': ['已跳过', 'Skipped'],
  'nodeTeamRules.status.error': ['失败', 'Failed'],
  'nodeTeamRules.status.failed': ['失败', 'Failed'],
  'nodeTeamRules.status.disabled': ['未启用', 'Disabled'],
  'nodeTeamRules.status.reported': ['已上报', 'Reported'],
  'nodeTeamRules.revision': ['修订 r{rev}', 'rev r{rev}'],
  'nodeTeamRules.reason': ['原因：{reason}', 'reason: {reason}'],
});

export type TeamRulesColumns = Pick<
  Session,
  'team_rules_status' | 'team_rules_reason' | 'team_rules_at' | 'team_rules_revision'
>;

export type NodeTeamRulesKind = 'disabled' | 'applied' | 'skipped' | 'error' | 'reported';

export interface NodeTeamRulesStatus {
  enabled: boolean;
  kind: NodeTeamRulesKind;
  label: string;
  tone: NodeDirectStorageTone;
  revision: number | null;
  status: string | null;
  reason: string | null;
  at: string | null;
}

const KNOWN_STATUS_KEYS = new Set([
  'applied',
  'current',
  'ok',
  'synced',
  'outdated',
  'skipped',
  'error',
  'failed',
  'disabled',
]);

function cleanText(raw: unknown, maxLen = 120): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function cleanRevision(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
  }
  return null;
}

function formatTeamRulesAt(raw: string | null): string | null {
  if (!raw) return null;
  const parsed = parseHubTime(raw);
  return parsed ? parsed.toLocaleString() : raw;
}

/**
 * Evaluate the four `team_rules_*` session columns into an operator-readable status.
 * When all four columns are empty (`null`, `undefined`, or blank string), returns an
 * explicit disabled state instead of blank output.
 */
export function nodeTeamRulesStatus(
  input: TeamRulesColumns | null | undefined,
): NodeTeamRulesStatus {
  const status = cleanText(input?.team_rules_status, 48);
  const reason = cleanText(input?.team_rules_reason, 120);
  const atRaw = cleanText(input?.team_rules_at, 64);
  const revision = cleanRevision(input?.team_rules_revision);

  if (status === null && reason === null && atRaw === null && revision === null) {
    return {
      enabled: false,
      kind: 'disabled',
      label: t('nodeTeamRules.disabled'),
      tone: 'muted',
      revision: null,
      status: null,
      reason: null,
      at: null,
    };
  }

  const normalized = status ? status.toLowerCase() : '';
  let kind: NodeTeamRulesKind;
  let tone: NodeDirectStorageTone;
  let statusText: string;

  if (normalized === 'error' || normalized === 'failed') {
    kind = 'error';
    tone = 'warn';
    statusText = t(`nodeTeamRules.status.${normalized}`);
  } else if (normalized === 'outdated') {
    kind = 'skipped';
    tone = 'warn';
    statusText = t('nodeTeamRules.status.outdated');
  } else if (normalized === 'skipped' || normalized === 'disabled') {
    kind = 'skipped';
    tone = 'muted';
    statusText = t(`nodeTeamRules.status.${normalized}`);
  } else if (normalized === 'applied' || normalized === 'current' || normalized === 'ok' || normalized === 'synced') {
    kind = 'applied';
    tone = 'ok';
    statusText = t(`nodeTeamRules.status.${normalized}`);
  } else if (status) {
    kind = 'reported';
    tone = reason ? 'warn' : 'muted';
    statusText = KNOWN_STATUS_KEYS.has(normalized) ? t(`nodeTeamRules.status.${normalized}`) : status;
  } else {
    kind = 'reported';
    tone = reason ? 'warn' : 'ok';
    statusText = t('nodeTeamRules.status.reported');
  }

  const parts: string[] = [statusText];
  if (revision !== null) parts.push(t('nodeTeamRules.revision', { rev: revision }));
  if (reason !== null) parts.push(t('nodeTeamRules.reason', { reason }));
  const formattedAt = formatTeamRulesAt(atRaw);
  if (formattedAt) parts.push(formattedAt);

  return {
    enabled: true,
    kind,
    label: parts.join(' · '),
    tone,
    revision,
    status,
    reason,
    at: atRaw,
  };
}
