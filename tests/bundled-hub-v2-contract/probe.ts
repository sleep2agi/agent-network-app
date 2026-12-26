// Pure packaged contract selection gate. Not HTTP, daemon or native UI acceptance.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildAnetArgs } from '/candidate/src/create-node-validate.ts';
function check(name: string, ok: boolean) {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}`);
  if (!ok) process.exit(1);
}
const manifest = JSON.parse(readFileSync('/candidate/package.json', 'utf8'));
check('exact candidate version', manifest.version === '0.9.17');
check('product pin agrees', JSON.parse(readFileSync('/fixture/package.json', 'utf8')).dependencies['@sleep2agi/commhub-server'] === manifest.version);
const locked = JSON.parse(readFileSync('/fixture/package-lock.json', 'utf8')).packages['node_modules/@sleep2agi/commhub-server'];
check('product lock agrees', locked.version === manifest.version && locked.integrity === 'sha512-Hx6XEs0ntmv0SSAA6bVTvxxfkpsneFlFsZlGGXs+rpzG8wEauXGly6KPlbjrAC7mIwA0JdGhktwTwwdus800Kg==');
check('Rust expected Hub agrees', readFileSync('/fixture/local_hub.rs', 'utf8').includes(`const EXPECTED_HUB_VERSION: &str = "${manifest.version}";`));
// These files match the exact main ancestor 472b16b682596c252fb43a37ecd9696522df8064.
const sourceHashes = {
  'runtime-install.ts': 'f5dc1616bb7e0a0b6721aa42e30cdb5e9e74d8fd6f09b3d239ba3eb52657431d',
  'create-node-validate.ts': '3da5d29c679b34022b369eb172a946a872f5fe8aba9bd9a97fa6cdb1ea999088',
  'db.ts': '8885bd90da64cc62fa8547127ab613cbd71ba7934ad5212aa24c488d44dc8107',
  'tools.ts': 'a1944d752b5e168dc82d3b1e9d316d8bd0a8a080db943fda01dbdaab53732ad7',
  'server.ts': '0096b068818aea6a88a7fc3838009d48f75a3aea5155f6c7925a34e946a59f64',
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
