#!/usr/bin/env bash
# Installed by the administrator. Only a checked push to the personal deployment branch may advance the site.
set -euo pipefail
base=${SITE_ROOT:-/srv/zhejiang-exam}
repo=FitzLeewenlei/zhentijiexi-zhejiang
branch=aliyun-deploy
url="https://github.com/$repo.git"
api="https://api.github.com/repos/$repo/actions"
release="$(dirname "$(realpath "$0")")/release.sh"
exec 8>"$base/.poll.lock"
flock -n 8 || exit 0
if [[ -f "$base/.updates-paused" ]]; then echo 'Automatic updates are paused'; exit 0; fi
[[ -s "$base/current/dist/release-id.txt" ]] || { echo 'Complete the initial manual publish first' >&2; exit 1; }
previous=$(cat "$base/current/dist/release-id.txt")
export GIT_TERMINAL_PROMPT=0 GIT_DIR="$base/repository.git"
if [[ ! -d "$GIT_DIR" ]]; then git init --quiet --bare "$GIT_DIR"; fi
git fetch --quiet --no-tags "$url" "refs/heads/$branch:refs/remotes/github/$branch"
revision=$(git rev-parse "refs/remotes/github/$branch^{commit}")
[[ "$previous" != "$revision" ]] || { echo "Current release $revision"; exit 0; }
git merge-base --is-ancestor "$previous" "$revision" || { echo 'Review divergent deployment history' >&2; exit 1; }
fetch_json() { curl -fsS --proto '=https' --connect-timeout 8 --max-time 25 -H 'Accept: application/vnd.github+json' "$1"; }
runs=$(fetch_json "$api/runs?event=push&branch=$branch&head_sha=$revision&per_page=100")
run=$(jq -c --arg sha "$revision" --arg repo "$repo" --arg branch "$branch" '
  [.workflow_runs[] | select(.path==".github/workflows/checks.yml" and .event=="push" and
    .head_sha==$sha and .head_branch==$branch and .head_repository.full_name==$repo)]
  | max_by(.run_number, .run_attempt) | select(.status=="completed" and .conclusion=="success")' <<< "$runs")
[[ -n "$run" ]] || { echo "Waiting for successful GitHub checks for $revision"; exit 0; }
id=$(jq -er '.id|numbers' <<< "$run")
attempt=$(jq -er '.run_attempt|numbers' <<< "$run")
jobs=$(fetch_json "$api/runs/$id/attempts/$attempt/jobs?per_page=100")
if ! jq -e '[.jobs[] | select(.status=="completed" and .conclusion=="success") | .name] | (index("verify")!=null and index("windows")!=null)' <<< "$jobs" >/dev/null; then
  echo "Both verify and windows must pass for $revision"; exit 1
fi
"$release" stage "$revision"
latest=$(git ls-remote --exit-code "$url" "refs/heads/$branch")
[[ "${latest%%[[:space:]]*}" == "$revision" ]] || { echo 'A newer revision arrived during staging'; exit 0; }
"$release" auto-publish "$revision" "$previous"
