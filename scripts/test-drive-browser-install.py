"""Offline command-boundary checks; real Actions installation remains required."""
import os
import shutil
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('install-drive-browser.sh')

class InstallTest(unittest.TestCase):
    def run_install(self, hit, fail='', sources='default', retry=False):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # Never run the test installer against a developer's real APT sources.
            etc = root / 'apt'
            parts = etc / 'sources.list.d'
            parts.mkdir(parents=True)
            script = root / SCRIPT.name
            script.write_text(SCRIPT.read_text().replace('/etc/apt/', f'{etc}/'))
            (parts / 'microsoft.list').write_text('deb https://packages.microsoft.com/ubuntu/24.04/prod noble main\n')
            if sources != 'default':
                uri = 'http://archive.ubuntu.com/ubuntu/'
                if sources == 'mirrors':
                    mirrors = etc / 'apt-mirrors.txt'
                    mirrors.write_text('http://us-east-2.ec2.archive.ubuntu.com/ubuntu/\n')
                    uri = f'mirror+file:{mirrors}'
                (parts / 'ubuntu.sources').write_text(
                    f'Types: deb\nURIs: {uri}\nSuites: noble noble-updates noble-security\n'
                    'Components: main\nSigned-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg\n')
            (root / 'lists/partial').mkdir(parents=True)
            def snapshot():
                return {p: p.read_bytes() for p in etc.rglob('*') if p.is_file()}
            before = snapshot()
            binaries = root / 'bin'
            binaries.mkdir()
            pw = root / 'pw/node_modules/.bin'
            pw.mkdir(parents=True)
            sudo = binaries / 'sudo'
            sudo.write_text('#!/bin/bash\necho "sudo $*" >> "$LOG"\nexec "$@"\n')
            sudo.chmod(0o755)
            for path in [binaries / 'npm', binaries / 'node', binaries / 'dpkg', pw / 'playwright']:
                path.write_text('#!/bin/bash\necho "$(basename "$0") $*" >> "$LOG"\n'
                                'if [[ "$1" == install-deps ]]; then\n'
                                '  echo "apt-config=$APT_CONFIG" >> "$LOG"\n'
                                '  cat "$APT_CONFIG" >> "$LOG" || exit 43\n'
                                '  if [[ $CHECK_URIS == 1 ]]; then\n'
                                '    apt-get -o Dir::State::lists="$FIXTURE/lists" -o Dir::Etc="$FIXTURE/apt" \\\n'
                                '      -o Debug::NoLocking=1 --print-uris update >> "$LOG" || exit 45\n'
                                '  fi\n'
                                '  for f in "$(dirname "$APT_CONFIG")"/{ubuntu.sources,mirrors.txt}; do\n'
                                '    if [[ -f $f ]]; then cat "$f" >> "$LOG"; fi\n'
                                '  done\n'
                                'elif [[ -n $APT_CONFIG ]]; then exit 44; fi\n'
                                'if [[ -n "$FAIL" && "$*" == *"$FAIL"* ]]; then exit 42; fi\n')
                path.chmod(0o755)
            env = dict(os.environ, PATH=f'{binaries}:{os.environ["PATH"]}',
                       DRIVE_PW_PREFIX=str(root / 'pw'), LOG=str(root / 'log'),
                       PLAYWRIGHT_CACHE_HIT=hit, FAIL=fail, FIXTURE=str(root),
                       CHECK_URIS='1' if sources == 'ubuntu' and shutil.which('apt-get') else '0')
            env.pop('APT_CONFIG', None)
            env['DRIVE_APT_PREFER_ARCHIVE'] = '1' if retry else ''
            result = subprocess.run(['bash', str(script)], env=env, capture_output=True)
            log = (root / 'log').read_text()
            self.assertEqual(before, snapshot())
            for line in log.splitlines():
                if line.startswith('apt-config='):
                    self.assertFalse(Path(line.split('=', 1)[1]).exists())
            return result.returncode, log

    def test_hosted_runner_uses_ubuntu_only(self):
        code, log = self.run_install('true', sources='ubuntu')
        self.assertEqual(code, 0)
        self.assertIn('/sources.list.d/ubuntu.sources";', log)
        self.assertIn('Dir::Etc::sourceparts "-";', log)
        self.assertNotIn('AllowInsecure', log)
        if shutil.which('apt-get'):
            # Print targets offline with test-only state. No source or list on the host is touched.
            self.assertIn('/ubuntu/dists/noble-security/InRelease', log)
            self.assertNotIn('packages.microsoft.com', log)

    def test_mirror_override_preserves_suite_and_key(self):
        code, log = self.run_install('', sources='mirrors')
        self.assertEqual(code, 0)
        self.assertIn('URIs: mirror+file:/tmp/anet-drive-apt.', log)
        self.assertIn('noble-security', log)
        self.assertIn('Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg', log)
        self.assertIn('azure.archive.ubuntu.com', log)
        self.assertNotIn('ec2.archive.ubuntu.com', log)

    def test_retry_switches_ubuntu_mirror_without_changing_trust(self):
        for retry in (False, True):
            with self.subTest(retry=retry):
                code, log = self.run_install('true', sources='mirrors', retry=retry)
                self.assertEqual(code, 0)
                first, second = ('archive', 'azure.archive') if retry else ('azure.archive', 'archive')
                self.assertIn(f'http://{first}.ubuntu.com/ubuntu/\tpriority:1\n', log)
                self.assertIn(f'http://{second}.ubuntu.com/ubuntu/\tpriority:2\n', log)
                self.assertIn('Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg', log)
                self.assertIn('noble-security', log)
                self.assertNotIn('ec2.archive.ubuntu.com', log)
                self.assertNotIn('AllowInsecure', log)
                self.assertIn('node --input-type=module', log)

    def test_exact_hit_skips_browser_download(self):
        code, log = self.run_install('true')
        self.assertEqual(code, 0)
        self.assertIn('playwright install-deps chromium', log)
        self.assertNotIn('Dir::Etc::sourceparts', log)
        self.assertIn('sudo timeout --signal=TERM --kill-after=10s 180s', log)
        self.assertLess(log.index('dpkg --configure -a'), log.index('playwright install-deps chromium'))
        self.assertNotIn('playwright install chromium', log)
        self.assertIn('node --input-type=module', log)

    def test_miss_downloads_browser(self):
        code, log = self.run_install('')
        self.assertEqual(code, 0)
        self.assertIn('playwright install chromium', log)

    def test_dependency_failure_stops_before_download(self):
        code, log = self.run_install('', 'install-deps')
        self.assertEqual(code, 42)
        self.assertNotIn('playwright install chromium', log)
        self.assertNotIn('node --input-type=module', log)

    def test_failed_package_repair_stops_install(self):
        code, log = self.run_install('', '--configure')
        self.assertEqual(code, 42)
        self.assertNotIn('playwright install-deps chromium', log)

if __name__ == '__main__':
    unittest.main()
