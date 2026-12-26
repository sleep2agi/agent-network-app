// Pure packaged contract selection gate. Not HTTP, daemon or native UI acceptance.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildAnetArgs } from '/candidate/src/create-node-validate.ts';
function check(name: string, ok: boolean) {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}`);
  if (!ok) process.exit(1);
}
const manifest = JSON.parse(readFileSync('/candidate/package.json', 'utf8'));
check('exact candidate version', manifest.version === '0.9.18');
check('product pin agrees', JSON.parse(readFileSync('/fixture/package.json', 'utf8')).dependencies['@sleep2agi/commhub-server'] === manifest.version);
const locked = JSON.parse(readFileSync('/fixture/package-lock.json', 'utf8')).packages['node_modules/@sleep2agi/commhub-server'];
check('product lock agrees', locked.version === manifest.version && locked.integrity === 'sha512-8AdzgeNmRc6gdJYu9p+AXxO7coOq3THpcFvVkgj9a1s8kGIHpt3IV1A+4tmkMzb5oLb22tmV4nyDSK3MDKa8bQ==');
check('Rust expected Hub agrees', readFileSync('/fixture/local_hub.rs', 'utf8').includes(`const EXPECTED_HUB_VERSION: &str = "${manifest.version}";`));
// These files match the exact main ancestor c98508c1dca19627f8007db78d36482f7844be42.
const sourceHashes = {
  'runtime-install.ts': 'f5dc1616bb7e0a0b6721aa42e30cdb5e9e74d8fd6f09b3d239ba3eb52657431d',
  'create-node-validate.ts': '3da5d29c679b34022b369eb172a946a872f5fe8aba9bd9a97fa6cdb1ea999088',
  'db.ts': '3e7f5a2a0dbf4e09194a39c5ea9480ef9fd4de8cd6f392b0f5c6de1e2733b151',
  'tools.ts': '5ae378fba6cba4457a716b0a039db45d0aba4059de37cdf38f1821b65ab2078c',
  'server.ts': 'c048b44d8494dbd4be899b9fe87198a461be0c4bec12754db5df99889efe60c5',
};
for (const [file, digest] of Object.entries(sourceHashes)) {
  check(`main-ancestor contract source ${file}`, createHash('sha256').update(readFileSync(`/candidate/src/${file}`)).digest('hex') === digest);
}
const spec = { name: 'test894', runtime: 'opencode-cli' as const, model: 'stub/stub-model' };
check('V1 baseline accepted', buildAnetArgs(spec).includes('opencode-cli'));
let refusal = '';
try { buildAnetArgs({ ...spec, flags: { opencodeGeneration: 'v2' } }); }
catch (error) { refusal = (error as { code: string }).code; }
check('V2 missing explicit opt-in refused precisely', refusal === 'opencode_v2_requires_unsafe_opt_in');
const args = buildAnetArgs({ ...spec, flags: { opencodeGeneration: 'v2', opencodeUnsafeTools: true } });
check('V2 generation emitted', args[args.indexOf('--opencode-generation') + 1] === 'v2');
check('V2 exact argv includes valueless explicit opt-in', JSON.stringify(args) === JSON.stringify([
  'node', 'create', 'test894', '--runtime', 'opencode-cli', '--model', 'stub/stub-model',
  '--opencode-generation', 'v2', '--opencode-unsafe-tools',
]));
// Necessary source contract, not sufficient proof of runtime migration/ack behavior.
for (const file of ['db.ts', 'tools.ts', 'server.ts']) {
  check(`launch proof source contract in ${file}`, readFileSync(`/candidate/src/${file}`, 'utf8').includes('launch_verified_at'));
}
console.log('PASS: candidate selection gate only; require real HTTP/daemon/native UI gates next');
