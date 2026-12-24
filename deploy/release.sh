#!/usr/bin/env bash
# Run as the deployment user, in a trusted checkout. The service has its own read-only identity.
set -euo pipefail
action=${1:-}
revision=${2:-}
base=${SITE_ROOT:-/srv/zhejiang-exam}
[[ "$base" = /* && -d "$base/releases" ]] || { echo 'Initialize the release directory first' >&2; exit 1; }
exec 9>"$base/.release.lock"
flock -x 9
case "$action" in
  pause) touch "$base/.updates-paused"; echo 'Automatic updates paused'; exit 0 ;;
  resume) rm -f -- "$base/.updates-paused"; echo 'Automatic updates resumed'; exit 0 ;;
  stage|publish|rollback|auto-publish) [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || exit 2 ;;
  *) echo 'Usage: deploy/release.sh stage|publish|rollback FULL_COMMIT_SHA, or pause|resume' >&2; exit 2 ;;
esac
if [[ "$action" == auto-publish ]]; then
  [[ -e "$base/.updates-paused" ]] && { echo 'Automatic updates paused'; exit 0; }
  [[ "$(cat "$base/current/dist/release-id.txt")" == "${3:-}" ]] || { echo 'Active release changed during staging'; exit 0; }
fi
origin="http://127.0.0.1:${SERVICE_PORT:-3000}"
destination="$base/releases/$revision"
scratch=$(mktemp -d "$base/releases/.stage.XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
if [[ ! -d "$destination" ]]; then
  [[ "$action" != rollback ]] || { echo 'Requested rollback release is absent' >&2; exit 1; }
  git cat-file -e "$revision^{commit}"
  mkdir "$scratch/source"
  git archive "$revision" | tar -xf - -C "$scratch/source"
  (
    cd "$scratch/source"
    npm ci
    npm run build
    npm prune --omit=dev --ignore-scripts
    test -s dist/index.html && test -s dist/data/catalog.json
    printf '%s\n' "$revision" > dist/release-id.txt
    chmod -R a+rX dist server db node_modules
    chmod a+r package.json review.js
    chmod a+rx .
  )
  mv -T "$scratch/source" "$destination"
fi
[[ "$(cat "$destination/dist/release-id.txt")" == "$revision" ]] || { echo 'Release identity mismatch' >&2; exit 1; }
[[ "$action" != stage ]] || { echo "Staged $revision"; exit 0; }
if [[ "$action" == rollback ]]; then touch "$base/.updates-paused"; fi
ln -s "$destination" "$scratch/candidate"
mv -Tf "$scratch/candidate" "$base/candidate"
if ! sudo -n /usr/bin/systemctl start zhejiang-exam-schema; then
  unlink "$base/candidate"
  echo 'Read-only schema check failed before switching the site; see journalctl -u zhejiang-exam-schema' >&2
  exit 1
fi
unlink "$base/candidate"
previous=$(readlink -f "$base/current" || true)
switch_to() {
  ln -s "$1" "$scratch/next"
  mv -Tf "$scratch/next" "$base/current"
}
healthy() {
  local expected=$1
  sudo -n /usr/bin/systemctl restart zhejiang-exam &&
    curl --noproxy '*' --retry 12 --retry-connrefused --retry-delay 1 --max-time 3 -fsS "$origin/api/health" |
      node -e "let s='';process.stdin.on('data',x=>s+=x);process.stdin.on('end',()=>{if(JSON.parse(s).database!=='connected')process.exitCode=1})" &&
    [[ "$(curl --noproxy '*' --max-time 3 -fsS "$origin/release-id.txt")" == "$expected" ]]
}
switch_to "$destination"
if ! healthy "$revision"; then
  touch "$base/.updates-paused"
  if [[ "$previous" == "$base/releases/"* && -s "$previous/dist/release-id.txt" ]]; then
    switch_to "$previous"
    healthy "$(cat "$previous/dist/release-id.txt")" || { echo 'Previous release also failed health checks' >&2; exit 1; }
    echo 'Previous release restored after failed health check' >&2
  fi
  exit 1
fi
echo "Active release $revision"
