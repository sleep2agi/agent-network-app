import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { updateStore } from '../scripts/ios-store-update.mjs';

const workflow = readFileSync('.github/workflows/ios-app-store-metadata.yml', 'utf8');
assert.match(workflow, /if: github.ref == 'refs\/heads\/main'/);
assert.match(workflow, /dry_run:[\s\S]+?type: boolean\s+default: true/);
assert.doesNotMatch(workflow, /首个上架版本|First App Store release/);
const updateStep = workflow.split("if: inputs.operation != 'metadata'")[1].split('run: node scripts/ios-store-update')[0];
assert.doesNotMatch(updateStep, /DEMO_|inputs\.demo/);

const env = {
  GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', DRY_RUN: 'false',
  VERSION: '1.0.10', BUILD_NUMBER: '987', OPERATION: 'prepare-update', PHASED_RELEASE: 'false',
  RELEASE_TYPE: 'AFTER_APPROVAL', SUBMIT_FOR_REVIEW: 'false', WHATS_NEW: '{"zh":"新说明","en":"New features"}',
};
const release = { OPERATION: 'release-approved', WHATS_NEW: '', RELEASE_TYPE: '' };
const submit = { OPERATION: 'submit-update', SUBMIT_FOR_REVIEW: 'true' };
const linked = { build: { data: { type: 'builds', id: 'new' } } };
const item = { attributes: { state: 'READY_FOR_REVIEW' }, relationships: { appStoreVersion: { data: { id: 'version' } } } };
function fixture() {
  const writes = [], logs = [];
  const ctx = {
    builds: [{ id: 'new', attributes: { version: '987', processingState: 'VALID', expired: false, buildAudienceType: 'APP_STORE_ELIGIBLE' } }],
    target: null, previous: 'READY_FOR_DISTRIBUTION', submissions: [], items: [], dropUpdate: false, more: false,
    locales: [{ id: 'zh', attributes: { locale: 'zh-Hans' } }, { id: 'en', attributes: { locale: 'en-US' } }],
  };
  const request = async (method, path, body, timeout) => {
    assert.equal(timeout, 20000);
    const route = path.split('?')[0];
    if (method === 'GET') {
      if (route === 'builds') {
        assert.match(path, /filter\[app\]=6785448946&filter\[preReleaseVersion.platform\]=IOS&filter\[version\]=987/);
        return { data: ctx.builds };
      }
      if (route === 'apps/6785448946/appStoreVersions') return {
        data: [{ id: 'old', attributes: { versionString: '1.0.9', platform: 'IOS', appVersionState: ctx.previous } },
          ...(ctx.target ? [ctx.target] : [])], links: { next: ctx.more ? 'more' : null },
      };
      if (route === 'appStoreVersions/version/appStoreVersionLocalizations') return { data: ctx.locales };
      if (route === 'reviewSubmissions') return { data: ctx.submissions };
      if (route === 'reviewSubmissions/sub/items') return { data: ctx.items };
    } else {
      writes.push(method + ' ' + route);
      const { data } = body;
      if (route === 'appStoreVersions') {
        assert.deepEqual(data.relationships.app.data, { type: 'apps', id: '6785448946' });
        assert.deepEqual(data.relationships.build, linked.build);
        ctx.target = { ...data, id: 'version', attributes: { ...data.attributes, appVersionState: 'PREPARE_FOR_SUBMISSION' } };
      } else if (route === 'appStoreVersions/version') {
        ctx.target.relationships = data.relationships;
        Object.assign(ctx.target.attributes, data.attributes);
      } else if (route.startsWith('appStoreVersionLocalizations/')) {
        assert.deepEqual(Object.keys(data.attributes), ['whatsNew']);
        if (!ctx.dropUpdate) ctx.locales.find(r => r.id === data.id).attributes.whatsNew = data.attributes.whatsNew;
      } else if (route === 'appStoreVersionReleaseRequests') {
        assert.deepEqual(data.relationships.appStoreVersion.data, { type: 'appStoreVersions', id: 'version' });
        ctx.target.attributes.appVersionState = 'PROCESSING_FOR_DISTRIBUTION';
      } else if (route === 'reviewSubmissions') {
        return { data: { id: 'sub' } };
      } else if (route === 'reviewSubmissionItems') {
        assert.equal(data.relationships.reviewSubmission.data.id, 'sub');
        assert.equal(data.relationships.appStoreVersion.data.id, 'version');
        ctx.items.push(item);
      } else if (route === 'reviewSubmissions/sub') {
        assert.deepEqual(data.attributes, { submitted: true });
        return { data: { attributes: { state: 'WAITING_FOR_REVIEW' } } };
      } else throw new Error('unexpected write ' + route);
      return null;
    }
    throw new Error('unexpected read ' + route);
  };
  return { ctx, logs, writes, run: (input = {}) => updateStore({ ...env, ...input }, request, line => logs.push(line)) };
}

const dry = fixture();
await dry.run({ DRY_RUN: 'true' });
for (const patch of [{ GITHUB_REF: 'refs/heads/topic' }, { GITHUB_EVENT_NAME: 'push' }, { DRY_RUN: '' },
  { OPERATION: 'other' }, { BUILD_NUMBER: '' }, { SUBMIT_FOR_REVIEW: 'true' }, { PHASED_RELEASE: 'true' },
  { WHATS_NEW: 'bad json' }, { WHATS_NEW: '{"en":"missing zh"}' }, { VERSION: '1.0.8' }, release, submit]) {
  await assert.rejects(dry.run(patch));
}
dry.ctx.more = true;
await assert.rejects(dry.run(), /incomplete/);
dry.ctx.more = false;
dry.ctx.previous = 'PENDING_DEVELOPER_RELEASE';
await assert.rejects(dry.run(), /released predecessor/);
assert.deepEqual(dry.writes, []);
for (const change of [{ processingState: 'PROCESSING' }, { expired: true }, { version: '999' }, { buildAudienceType: 'INTERNAL_ONLY' }]) {
  const f = fixture();
  Object.assign(f.ctx.builds[0].attributes, change);
  await assert.rejects(f.run(), /eligible/);
  assert.deepEqual(f.writes, []);
}

const approved = fixture();
approved.ctx.target = { id: 'version', attributes: {
  platform: 'IOS', versionString: env.VERSION, releaseType: 'MANUAL', appVersionState: 'PENDING_DEVELOPER_RELEASE',
}, relationships: { build: { data: { id: 'another' } } } };
await assert.rejects(approved.run(release), /exact approved/);
approved.ctx.target.relationships = linked;
await assert.rejects(approved.run(), /not editable/);
await approved.run({ ...release, DRY_RUN: 'true' });
assert.deepEqual(approved.writes, []);
await approved.run(release);
await assert.rejects(approved.run(release), /exact approved/);
assert.deepEqual(approved.writes, ['POST appStoreVersionReleaseRequests']);

const f = fixture();
await f.run();
assert.deepEqual(f.writes, ['POST appStoreVersions', 'PATCH appStoreVersionLocalizations/zh', 'PATCH appStoreVersionLocalizations/en']);
assert.deepEqual(f.ctx.locales.map(r => r.attributes.whatsNew), ['新说明', 'New features']);
f.writes.length = 0;
await f.run();
await f.run({ ...submit, DRY_RUN: 'true' });
await assert.rejects(f.run({ ...submit, RELEASE_TYPE: 'MANUAL' }), /release type/);
await assert.rejects(f.run({ ...submit, WHATS_NEW: '{"en":"wrong","zh":"另一版"}' }), /localized notes/);
assert.deepEqual(f.writes, []);
await f.run(submit);
assert.deepEqual(f.writes, ['POST reviewSubmissions', 'POST reviewSubmissionItems', 'PATCH reviewSubmissions/sub']);
assert.doesNotMatch(f.logs.join(' '), /New features|新说明/);

const retry = fixture();
retry.ctx.dropUpdate = true;
await assert.rejects(retry.run(), /readback mismatch/);
retry.ctx.dropUpdate = false;
retry.ctx.target.relationships = {};
await retry.run();
retry.writes.length = 0;
retry.ctx.submissions = [{ id: 'sub', attributes: { state: 'IN_REVIEW' } }];
await assert.rejects(retry.run(submit), /active/);
retry.ctx.submissions[0].attributes.state = 'READY_FOR_REVIEW';
retry.ctx.items = [item, { relationships: {} }];
await assert.rejects(retry.run(submit), /unexpected items/);
assert.deepEqual(retry.writes, []);
retry.ctx.items = [item];
await retry.run(submit);
assert.deepEqual(retry.writes, ['PATCH reviewSubmissions/sub']);
console.log('PASS iOS store release, update and review gates');
