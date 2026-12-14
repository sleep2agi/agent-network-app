#!/usr/bin/env bash
set -euo pipefail
phase() {
  local name="$1" started status
  shift
  started=$SECONDS
  printf 'browser-install phase=%s event=start utc=%s\n' "$name" "$(date -u +%FT%TZ)"
  if "$@"; then status=0; else status=$?; fi
  printf 'browser-install phase=%s event=end elapsed_seconds=%s exit=%s utc=%s\n' \
    "$name" "$((SECONDS - started))" "$status" "$(date -u +%FT%TZ)"
  if (( status != 0 )) && [[ "$name" == dpkg-repair || "$name" == os-dependencies ]]; then
    # Read-only evidence. Use process names, not arguments that might contain credentials.
    # Diagnostics must not replace the original failing status or hang the retry.
    printf 'browser-install phase=%s event=lock-diagnostics\n' "$name"
    timeout --signal=TERM --kill-after=1s 5s ps -eo pid,ppid,pgid,sid,stat,etime,comm --forest || true
    timeout --signal=TERM --kill-after=1s 5s sudo -n lslocks --output PID,COMMAND,TYPE,MODE,PATH || true
  fi
  return "$status"
}
# Keep this version aligned with the exact browser-cache key and suite images.
export DRIVE_PW_PREFIX="${DRIVE_PW_PREFIX:-/tmp/pw}"
phase npm env PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --prefix "$DRIVE_PW_PREFIX" --no-audit --no-fund playwright@1.58.2
pw="$DRIVE_PW_PREFIX/node_modules/.bin/playwright"
# A prior timed-out apt attempt may have unpacked packages. Repair that state
# before retrying; never delete dpkg locks or ignore configuration failures.
phase dpkg-repair sudo timeout --signal=TERM --kill-after=5s 30s dpkg --configure -a
# Playwright calls apt-get update before installing Chromium's Ubuntu packages.
# Unrelated feeds (packages.microsoft.com returned 403 in #2075 and #2079)
# must not block that step. Limit APT_CONFIG to this one child process. Keep
# Ubuntu's original suites, security updates and Signed-By keys intact.
apt_tmp=$(mktemp -d /tmp/anet-drive-apt.XXXXXXXX)
trap 'rm -rf -- "$apt_tmp"' EXIT
apt_mirror_fallback() {
  local sources=/etc/apt/sources.list.d/ubuntu.sources list=/etc/apt/apt-mirrors.txt
  echo 'Acquire::Languages "none"; Acquire::http::Timeout "20"; Acquire::Retries "2";' \
    > "$apt_tmp/apt.conf" || return
  if [[ ! -s "$sources" ]]; then
    echo 'browser-install apt-sources=system-default'
    return 0
  fi
  # #1711: the hosted runner's EC2 mirrors can stall. Redirect its mirror
  # list in a private copy only. The _apt sandbox needs to read the list.
  if [[ -f "$list" ]] && grep -Fq "$list" "$sources"; then
    local primary=azure.archive.ubuntu.com secondary=archive.ubuntu.com
    if [[ "${DRIVE_APT_PREFER_ARCHIVE:-}" == 1 ]]; then
      primary=archive.ubuntu.com
      secondary=azure.archive.ubuntu.com
    fi
    printf 'browser-install first-mirror=%s\n' "$primary"
    { printf 'http://%s/ubuntu/\tpriority:1\n' "$primary"
      printf 'http://%s/ubuntu/\tpriority:2\n' "$secondary"
      sed -E '\#^https?://([a-z0-9-]+\.ec2\.archive|azure\.archive|archive)\.ubuntu\.com/#d' "$list"
    } > "$apt_tmp/mirrors.txt" || return
    sed "s|$list|$apt_tmp/mirrors.txt|g" "$sources" > "$apt_tmp/ubuntu.sources" || return
    chmod 711 "$apt_tmp" || return
    chmod 644 "$apt_tmp/mirrors.txt" || return
    sources="$apt_tmp/ubuntu.sources"
  fi
  printf 'Dir::Etc::sourcelist "%s";\nDir::Etc::sourceparts "-";\n' "$sources" >> "$apt_tmp/apt.conf" || return
  echo 'browser-install apt-sources=ubuntu'
}
phase apt-mirror-fallback apt_mirror_fallback
# Browser caches do not contain OS libraries. Install these separately; the caller
# bounds the entire attempt, including npm/apt, to 270 seconds.
# Playwright otherwise spawns sudo/apt itself: an unprivileged outer timeout
# cannot reliably terminate that root process, leaving dpkg locked on retry.
# Give the privileged process group its own shorter deadline and kill fallback.
phase os-dependencies sudo timeout --signal=TERM --kill-after=10s 180s \
  env APT_CONFIG="$apt_tmp/apt.conf" "$pw" install-deps chromium
if [[ "${PLAYWRIGHT_CACHE_HIT:-}" == true ]]; then
  echo 'Exact Playwright browser cache hit; skipping browser download.'
else
  phase browser-download "$pw" install chromium
fi
# Cache corruption must fail closed rather than silently download on a cache hit.
phase browser-launch node --input-type=module -e '
  const { chromium } = await import(process.env.DRIVE_PW_PREFIX + "/node_modules/playwright/index.mjs");
  const browser = await chromium.launch({ headless: true });
  await browser.close();
'
