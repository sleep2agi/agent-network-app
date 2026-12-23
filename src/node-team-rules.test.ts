// #4936: Node team_rules status — explicit bilingual "Disabled" when all 4 columns are empty,
// and faithful status / revision / reason / timestamp formatting when enabled.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import { nodeInfoFacts } from './node-info';
import { PRIMARY_FACT_LABELS, splitOverviewFacts } from './node-page-model';
import { nodeTeamRulesStatus } from './node-team-rules';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

function run() {
  // 1) All four columns null / undefined / whitespace -> explicit disabled state (never blank).
  for (const lang of ['zh', 'en'] as const) {
    setLanguagePreference(lang);
    for (const sample of [
      null,
      undefined,
      {},
      { team_rules_status: null, team_rules_reason: null, team_rules_at: null, team_rules_revision: null },
      { team_rules_status: '   ', team_rules_reason: '\n\t', team_rules_at: '', team_rules_revision: null },
    ]) {
      const res = nodeTeamRulesStatus(sample);
      assert.equal(res.enabled, false, `${lang} all-empty columns marked disabled`);
      assert.equal(res.kind, 'disabled');
      assert.equal(res.tone, 'muted');
      assert.equal(res.revision, null);
      assert.equal(res.status, null);
      assert.equal(res.reason, null);
      assert.equal(res.at, null);
      assert.ok(res.label.trim().length > 0, `${lang} disabled label must never be blank`);
      assert.equal(res.label, t('nodeTeamRules.disabled'));
      if (lang === 'zh') {
        assert.ok(res.label.includes('未启用') && res.label.includes('默认关闭'), 'zh disabled copy explains default-off');
      } else {
        assert.ok(res.label.includes('Disabled') && res.label.includes('off by default'), 'en disabled copy explains default-off');
      }
    }
  }

  // 2) Enabled & applied (zh + en).
  setLanguagePreference('zh');
  {
    const res = nodeTeamRulesStatus({
      team_rules_status: 'applied',
      team_rules_revision: 12,
      team_rules_reason: null,
      team_rules_at: '2026-12-23T10:00:00Z',
    });
    assert.equal(res.enabled, true);
    assert.equal(res.kind, 'applied');
    assert.equal(res.tone, 'ok');
    assert.equal(res.revision, 12);
    assert.ok(res.label.includes('已生效') && res.label.includes('修订 r12'), `zh applied label: ${res.label}`);
  }
  setLanguagePreference('en');
  {
    const res = nodeTeamRulesStatus({
      team_rules_status: 'applied',
      team_rules_revision: 12,
      team_rules_reason: null,
      team_rules_at: '2026-12-23T10:00:00Z',
    });
    assert.equal(res.enabled, true);
    assert.equal(res.kind, 'applied');
    assert.equal(res.tone, 'ok');
    assert.ok(res.label.includes('Applied') && res.label.includes('rev r12'), `en applied label: ${res.label}`);
  }

  // 3) Enabled & error with reason code (zh + en).
  setLanguagePreference('zh');
  {
    const res = nodeTeamRulesStatus({
      team_rules_status: 'error',
      team_rules_revision: 7,
      team_rules_reason: 'dir_not_writable',
      team_rules_at: '2026-12-23 10:15:00',
    });
    assert.equal(res.enabled, true);
    assert.equal(res.kind, 'error');
    assert.equal(res.tone, 'warn');
    assert.equal(res.reason, 'dir_not_writable');
    assert.ok(res.label.includes('失败') && res.label.includes('修订 r7') && res.label.includes('dir_not_writable'));
  }
  setLanguagePreference('en');
  {
    const res = nodeTeamRulesStatus({
      team_rules_status: 'error',
      team_rules_revision: 7,
      team_rules_reason: 'dir_not_writable',
      team_rules_at: '2026-12-23 10:15:00',
    });
    assert.equal(res.enabled, true);
    assert.equal(res.kind, 'error');
    assert.equal(res.tone, 'warn');
    assert.ok(res.label.includes('Failed') && res.label.includes('rev r7') && res.label.includes('dir_not_writable'));
  }

  // 4) Skipped / outdated / partial-column reports stay enabled and preserve real fields.
  setLanguagePreference('zh');
  {
    const skipped = nodeTeamRulesStatus({
      team_rules_status: 'skipped',
      team_rules_reason: 'no_workdir',
      team_rules_revision: null,
      team_rules_at: null,
    });
    assert.equal(skipped.enabled, true);
    assert.equal(skipped.kind, 'skipped');
    assert.equal(skipped.tone, 'muted');
    assert.ok(skipped.label.includes('已跳过') && skipped.label.includes('no_workdir'));

    const revOnly = nodeTeamRulesStatus({
      team_rules_status: null,
      team_rules_reason: null,
      team_rules_revision: 3,
      team_rules_at: null,
    });
    assert.equal(revOnly.enabled, true);
    assert.equal(revOnly.revision, 3);
    assert.ok(revOnly.label.includes('r3'));
  }

  // 5) nodeInfoFacts + splitOverviewFacts integration in both zh & en.
  for (const lang of ['zh', 'en'] as const) {
    setLanguagePreference(lang);
    const facts = nodeInfoFacts(
      { alias: 'node-a', status: 'idle', team_rules_status: null, team_rules_reason: null, team_rules_at: null, team_rules_revision: null },
      null,
      'https://hub.example',
    );
    const row = facts.find(f => f.testID === 'node-team-rules-status');
    assert.ok(row, `${lang} nodeInfoFacts emits node-team-rules-status`);
    assert.equal(row.value, t('nodeTeamRules.disabled'), `${lang} empty team_rules shows explicit disabled text`);
    assert.equal(row.tone, 'muted');
    assert.ok(PRIMARY_FACT_LABELS.includes(row.label), `${lang} label is included in PRIMARY_FACT_LABELS`);
    assert.ok(splitOverviewFacts(facts).primary.some(f => f.testID === 'node-team-rules-status'), `${lang} appears directly in Overview primary card`);
  }
  setLanguagePreference('zh');

  // 6) Static wiring & hygiene checks.
  const rulesSection = read('./NodeRulesSection.tsx');
  const modSrc = read('./node-team-rules.ts');
  assert.ok(rulesSection.includes('nodeTeamRulesStatus(session)'), 'NodeRulesSection evaluates team_rules status');
  assert.ok(rulesSection.includes('testID="node-rules-team-status"'), 'NodeRulesSection renders team rules status banner');
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(modSrc), 'node-team-rules.ts has zero console.* calls');

  console.log('PASS #4936: node team_rules disabled state, enabled/error formatting, zh/en i18n & NodeDetail/NodeRulesSection wiring');
}

run();
