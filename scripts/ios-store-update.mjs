#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { createAscRequest } from './ios-distribute-internal.mjs';

// Only this app and platform. Only release an existing approved binary on an
// explicit release-approved dispatch. Preparing an update never submits it.
const app = '6785448946';
const link = (type, id) => ({ data: { type, id } });
const state = row => row?.attributes.appVersionState ?? row?.attributes.appStoreState;
const buildId = row => row?.relationships?.build?.data?.id;
function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}
function parseCopy(raw) {
  let copy;
  try { copy = JSON.parse(raw); } catch { throw new Error('whats_new must be JSON containing zh and en'); }
  for (const key of ['zh', 'en']) {
    requireThat(typeof copy?.[key] === 'string' && copy[key].trim() && copy[key].length <= 4000,
      'whats_new requires zh and en (1–4000 characters each)');
  }
  return { zh: copy.zh.trim(), en: copy.en.trim() };
}
function newer(a, b) {
  const parts = b.split('.').map(Number);
  for (let i = 0; i < 3; ++i) {
    const diff = Number(a.split('.')[i] ?? 0) - (parts[i] ?? 0);
    if (diff) return diff > 0;
  }
  return false;
}

export async function updateStore(env, request, log = console.log) {
  const { OPERATION: op, VERSION: version, BUILD_NUMBER: number, RELEASE_TYPE: mode } = env;
  const release = op === 'release-approved', submit = op === 'submit-update';
  requireThat(env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch',
    'requires manual dispatch on main');
  requireThat(release || submit || op === 'prepare-update', 'invalid operation');
  requireThat(/^\d{1,9}(\.\d{1,9}){1,2}$/.test(version) && /^[1-9]\d{0,9}$/.test(number),
    'an exact version and positive build number are required');
  requireThat(['true', 'false'].includes(env.DRY_RUN) && env.PHASED_RELEASE === 'false'
    && env.SUBMIT_FOR_REVIEW === String(submit), 'check dry_run, phased_release and submit_for_review');
  requireThat(release ? !mode && !env.WHATS_NEW : ['AFTER_APPROVAL', 'MANUAL'].includes(mode),
    'updates require a release_type, approved releases forbid metadata changes');
  const copy = release ? null : parseCopy(env.WHATS_NEW);
  const dry = env.DRY_RUN === 'true';
  const list = async path => {
    const page = await request('GET', path, undefined, 20000);
    requireThat(Array.isArray(page?.data) && !page.links?.next, 'incomplete Apple result, cannot select safely');
    return page.data;
  };
  const write = async (method, path, data) => {
    requireThat(!dry, 'dry run cannot write');
    return (await request(method, path, { data }, 20000))?.data;
  };
  const versions = () => list('apps/' + app + '/appStoreVersions?filter[platform]=IOS&include=build&limit=200');
  const select = rows => {
    const matches = rows.filter(row => row.attributes.platform === 'IOS' && row.attributes.versionString === version);
    requireThat(matches.length <= 1, 'ambiguous iOS version');
    return matches[0];
  };
  const builds = await list('builds?filter[app]=' + app + '&filter[preReleaseVersion.platform]=IOS&filter[version]=' + number + '&limit=10');
  const build = builds[0], b = build?.attributes;
  requireThat(builds.length === 1 && build.id && b.version === number && b.processingState === 'VALID'
    && b.expired === false && b.buildAudienceType === 'APP_STORE_ELIGIBLE',
    'expected one valid unexpired App Store eligible iOS build');
  const rows = await versions();
  let target = select(rows);
  log(JSON.stringify({ op, dry, version, build: number, state: state(target) ?? 'MISSING',
    releaseType: target?.attributes.releaseType, buildMatches: buildId(target) === build.id }));
  if (release) {
    requireThat(state(target) === 'PENDING_DEVELOPER_RELEASE' && buildId(target) === build.id
      && target.attributes.releaseType === 'MANUAL', 'expected the exact approved, manually held build');
    if (dry) return log('Would release this approved version only');
    await write('POST', 'appStoreVersionReleaseRequests', {
      type: 'appStoreVersionReleaseRequests', relationships: { appStoreVersion: link('appStoreVersions', target.id) },
    });
    return log('Release requested. Apple state: ' + state(select(await versions())));
  }

  if (!target) {
    const current = rows.filter(r => ['READY_FOR_DISTRIBUTION', 'READY_FOR_SALE'].includes(state(r)));
    requireThat(!submit && current.length === 1 && rows.every(r => r === current[0] ||
      state(r) === 'REPLACED_WITH_NEW_VERSION') && rows.every(r => newer(version, r.attributes.versionString)),
      'a new version requires a released predecessor and no pending version');
    if (dry) return log('Would create an iOS update, bind the selected build and prepare localized notes');
    const { copyright } = current[0].attributes;
    await write('POST', 'appStoreVersions', {
      type: 'appStoreVersions', attributes: { versionString: version, platform: 'IOS', releaseType: mode,
        ...(copyright && { copyright }) },
      relationships: { app: link('apps', app), build: link('builds', build.id) },
    });
    target = select(await versions());
  }
  requireThat(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'READY_FOR_REVIEW'].includes(state(target)),
    'version is not editable');
  requireThat(!buildId(target) || buildId(target) === build.id, 'another build is already linked');
  const matches = row => row?.id === target.id && buildId(row) === build.id && row.attributes.releaseType === mode;
  if (!matches(target)) {
    requireThat(!submit, 'prepare and verify the build and release type before submission');
    if (!dry) {
      await write('PATCH', 'appStoreVersions/' + target.id, {
        type: 'appStoreVersions', id: target.id, attributes: { releaseType: mode },
        relationships: { build: link('builds', build.id) },
      });
      requireThat(matches(select(await versions())), 'build or release type readback mismatch');
    }
  }

  const notes = async () => {
    const locales = await list('appStoreVersions/' + target.id + '/appStoreVersionLocalizations?limit=200');
    requireThat(locales.length && locales.every(r => r.id && r.attributes.locale), 'missing localization');
    return locales.map(r => ({ id: r.id, current: r.attributes.whatsNew,
      expected: r.attributes.locale.startsWith('zh') ? copy.zh : copy.en }));
  };
  const pending = (await notes()).filter(n => n.current !== n.expected);
  log('Localizations requiring update: ' + pending.length);
  if (!submit) {
    if (dry) return;
    for (const { id, expected } of pending) {
      await write('PATCH', 'appStoreVersionLocalizations/' + id, {
        type: 'appStoreVersionLocalizations', id, attributes: { whatsNew: expected },
      });
    }
    requireThat((await notes()).every(n => n.current === n.expected), 'localized notes readback mismatch');
    return log('Prepared and verified. No submission requested.');
  }
  requireThat(!pending.length, 'prepare the exact localized notes before submission');

  // Never submit another pending item, including an unrelated product-page change.
  const open = (await list('reviewSubmissions?filter[app]=' + app + '&filter[platform]=IOS&limit=200'))
    .filter(row => row.attributes.state !== 'COMPLETE');
  requireThat(!open.length || (open.length === 1 && open[0].attributes.state === 'READY_FOR_REVIEW'),
    'another review submission is active');
  let id = open[0]?.id;
  if (!id) {
    if (dry) return log('Would create an iOS review submission for the verified version only');
    id = (await write('POST', 'reviewSubmissions', {
      type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: link('apps', app) },
    }))?.id;
    requireThat(id, 'missing review submission ID');
  }
  const items = () => list('reviewSubmissions/' + id + '/items?include=appStoreVersion&limit=200');
  const exact = rows => rows.length === 1 && rows[0].relationships?.appStoreVersion?.data?.id === target.id
    && rows[0].attributes.state === 'READY_FOR_REVIEW';
  const before = await items();
  requireThat(!before.length || exact(before), 'unexpected items in pending review');
  if (dry) return log('Would submit only the verified iOS version for review');
  if (!before.length) {
    await write('POST', 'reviewSubmissionItems', { type: 'reviewSubmissionItems', relationships: {
      reviewSubmission: link('reviewSubmissions', id), appStoreVersion: link('appStoreVersions', target.id),
    } });
  }
  requireThat(matches(select(await versions())) && (await notes()).every(n => n.current === n.expected)
    && exact(await items()), 'review submission changed before submit');
  const submitted = await write('PATCH', 'reviewSubmissions/' + id, {
    type: 'reviewSubmissions', id, attributes: { submitted: true },
  });
  log('Review request accepted. Apple state: ' + submitted?.attributes?.state);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await updateStore(process.env, createAscRequest());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
