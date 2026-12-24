// The Hub prints a token *class* on a rejected request, never the token.
// See formatAuthRejection and maskRawTokenHint in mcp-rejection-log.ts.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const sensitive = /local-hub-bootstrap-password|[anu]tok_/;
const rejected = /^\[\d\d:\d\d:\d\d\] AUTH_REJECTED time=\S+ status=401 branch=auth reason=\S+ error=\S+ method=\S+ path=.{1,384} token_id=\S+ token_hint=[anu]tok_\*\*\*$/;

function checkLog(path) {
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    return readdirSync(path).reduce((n, file) => n + checkLog(join(path, file)), 0);
  }
  if (!stat.isFile()) throw new Error('Unexpected log entry');

  // Preserve bytes even for non-UTF8 logs. Never echo a matching line to CI.
  for (const line of readFileSync(path, 'latin1').split(/\r?\n/)) {
    if (!sensitive.test(line)) continue;
    // Exempt only the exact, final masked field. Scan the rest of that same line.
    if (!rejected.test(line) || sensitive.test(line.slice(0, line.lastIndexOf(' token_hint=')))) {
      throw new Error('Credential marker in packaged Hub log');
    }
  }
  return 1;
}

try {
  const count = process.argv.slice(2).reduce((n, path) => n + checkLog(path), 0);
  if (!count) throw new Error('No logs');
  console.log('Checked ' + count + ' packaged Hub logs');
} catch {
  console.error('Packaged Hub log audit failed. Check for missing logs or credential material.');
  process.exitCode = 1;
}
