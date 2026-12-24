#!/usr/bin/env bash
# Runs on a disposable GitHub-hosted Ubuntu runner with a synthetic local MySQL database.
set -Eeuo pipefail
trap 'echo "::error title=ECS rehearsal::Command failed at ${BASH_SOURCE[0]} line $LINENO (exit $?)"' ERR
[[ "${GITHUB_ACTIONS:-}" == true && -d /run/systemd/system && ! -e /srv/zhejiang-exam/current ]]
domain=zhejiang-ci.test
ca_dir="/etc/letsencrypt/live/$domain"
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
if ! command -v nginx >/dev/null; then
  sudo apt-get -qq update
  sudo apt-get -qq install -y nginx
fi
sudo install -d -m 0700 "$ca_dir"
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj "/CN=$domain" \
  -addext "subjectAltName=DNS:$domain" -keyout "$scratch/key" -out "$scratch/cert" 2>/dev/null
sudo install -m0600 "$scratch/key" "$ca_dir/privkey.pem"
sudo install -m0644 "$scratch/cert" "$ca_dir/fullchain.pem"
echo "Configuring Nginx and systemd"
sudo env PATH="$(dirname "$(command -v node)"):/usr/sbin:/usr/bin:/sbin:/bin" ./deploy/bootstrap.sh "$(id -un)" "$domain"
sudo install -m0644 .cloud-mysql/public_key.pem /etc/zhejiang-exam/mysql.pub
umask 077
sed 's|^DB_SERVER_PUBLIC_KEY_FILE=.*|DB_SERVER_PUBLIC_KEY_FILE=/etc/zhejiang-exam/mysql.pub|' .cloud-mysql/app.env > "$scratch/runtime"
printf '\nNODE_ENV=production\nTRUST_PROXY_HOPS=1\n' >> "$scratch/runtime"
sudo install -m0600 "$scratch/runtime" /etc/zhejiang-exam/server.env
umask 022
first=$(git rev-parse HEAD)
second=$(git -c user.name=CI -c user.email=ci@example.invalid commit-tree 'HEAD^{tree}' -p HEAD -m 'Synthetic release identity for rollback rehearsal')
./deploy/release.sh publish "$first"
base="https://$domain"
client=(curl --noproxy '*' -fsS --cacert "$scratch/cert" --resolve "$domain:443:127.0.0.1")
redirect=$(curl --noproxy '*' -sS -o /dev/null -w '%{http_code} %{redirect_url}' --resolve "$domain:80:127.0.0.1" "http://$domain/api/health")
[[ "$redirect" == "301 $base/api/health" ]]
[[ "$("${client[@]}" "$base/release-id.txt")" == "$first" ]]
"${client[@]}" "$base/data/catalog.json" | jq -e 'length==14'
"${client[@]}" "$base/api/health" | jq -e '.database=="connected"'
node -e "const c=require('node:crypto'); console.log(JSON.stringify({username:'Stage-'+c.randomUUID().slice(0,12),password:c.randomBytes(20).toString('hex')}))" > "$scratch/account"
"${client[@]}" -D "$scratch/headers" -c "$scratch/cookie" -H 'Content-Type: application/json' -H "Origin: $base" --data-binary "@$scratch/account" "$base/api/auth/register" >/dev/null
grep -Eiq '^set-cookie: __Host-zhejiang_session=.*Secure.*' "$scratch/headers"
grep -Eiq '^set-cookie: .*HttpOnly' "$scratch/headers"
grep -Eiq '^set-cookie: .*SameSite=Lax' "$scratch/headers"
"${client[@]}" -b "$scratch/cookie" -H 'Content-Type: application/json' -d '{"word":"release"}' "$base/api/wordbook" >/dev/null
"${client[@]}" -b "$scratch/cookie" -X PATCH -H 'Content-Type: application/json' -d '{"key":"pos","value":"on"}' "$base/api/settings" >/dev/null
practice="$base/api/practice/2026/r1"
"${client[@]}" -b "$scratch/cookie" -X PUT -H 'Content-Type: application/json' \
  -d '{"revision":0,"answers":{"1":"B"},"strokes":[{"pin":1,"color":2,"width":2,"points":[0,0,10,10]}]}' "$practice" | jq -e '.revision==1'
echo 'Rehearsing the GitHub promotion decision against a local copy of the deployment branch'
git init --bare --quiet "$scratch/personal.git"
git push --quiet "$scratch/personal.git" "$second:refs/heads/aliyun-deploy"
mkdir "$scratch/bin"
cat > "$scratch/bin/curl" <<'FIXTURE'
#!/usr/bin/env bash
case "${!#}" in
  https://api.github.com/*/actions/runs\?*)
    jq -nc --arg sha "$FIXTURE_SHA" --arg result "$FIXTURE_RESULT" '{workflow_runs:[{
      id:7,run_attempt:1,run_number:4,path:".github/workflows/checks.yml",head_sha:$sha,
      event:"push",head_branch:"aliyun-deploy",head_repository:{full_name:"FitzLeewenlei/zhentijiexi-zhejiang"},
      status:"completed",conclusion:$result}]}';;
  https://api.github.com/*/actions/runs/7/attempts/1/jobs\?*)
    jq -nc --arg windows "$FIXTURE_WINDOWS" '{jobs:[{name:"verify",status:"completed",conclusion:"success"},
      {name:"windows",status:"completed",conclusion:$windows}]}';;
  *) exec /usr/bin/curl "$@";;
esac
FIXTURE
chmod 755 "$scratch/bin/curl"
poll() {
  PATH="$scratch/bin:$PATH" GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="url.file://$scratch/personal.git.insteadOf" \
    GIT_CONFIG_VALUE_0=https://github.com/FitzLeewenlei/zhentijiexi-zhejiang.git \
    FIXTURE_RESULT="$1" FIXTURE_WINDOWS="$2" FIXTURE_SHA="$second" /usr/local/libexec/zhejiang-exam/auto-update.sh
}
poll failure success
[[ "$("${client[@]}" "$base/release-id.txt")" == "$first" ]]
if poll success skipped; then echo 'Missing Windows verification should block deployment'; exit 1; fi
poll success success
[[ "$("${client[@]}" "$base/release-id.txt")" == "$second" ]]
"${client[@]}" -b "$scratch/cookie" -H 'Content-Type: application/json' -d '{"word":"after-update"}' "$base/api/wordbook" >/dev/null
"${client[@]}" -b "$scratch/cookie" -X PATCH -H 'Content-Type: application/json' -d '{"key":"sidebar","value":"collapsed"}' "$base/api/settings" >/dev/null
./deploy/release.sh rollback "$first"
poll success success
sudo systemctl start zhejiang-exam-update
[[ "$("${client[@]}" "$base/release-id.txt")" == "$first" ]]
"${client[@]}" -b "$scratch/cookie" "$base/api/wordbook" | jq -e '[.items[].word]==["after-update","release"]'
"${client[@]}" -b "$scratch/cookie" "$base/api/settings" | jq -e '.pos=="on" and .sidebar=="collapsed"'
./deploy/release.sh resume
poll success success
[[ "$("${client[@]}" "$base/release-id.txt")" == "$second" ]]
# The candidate must pass a read-only schema check before replacing the running version.
git worktree add -q --detach "$scratch/incompatible" "$second"
printf '%s\n' "throw new Error('Synthetic pending migration');" > "$scratch/incompatible/server/migrate.js"
git -C "$scratch/incompatible" add server/migrate.js
git -C "$scratch/incompatible" -c user.name=CI -c user.email=ci@example.invalid commit -qm 'Synthetic incompatible candidate'
incompatible=$(git -C "$scratch/incompatible" rev-parse HEAD)
if ./deploy/release.sh publish "$incompatible"; then echo 'Schema gate should block publication'; exit 1; fi
[[ "$("${client[@]}" "$base/release-id.txt")" == "$second" ]]
git -C "$scratch/incompatible" restore --source="$second" -- server/migrate.js
printf '%s\n' "throw new Error('Synthetic startup failure');" > "$scratch/incompatible/server/index.js"
git -C "$scratch/incompatible" add server/migrate.js server/index.js
git -C "$scratch/incompatible" -c user.name=CI -c user.email=ci@example.invalid commit -qm 'Synthetic unhealthy application'
unhealthy=$(git -C "$scratch/incompatible" rev-parse HEAD)
if ./deploy/release.sh publish "$unhealthy"; then echo 'Unhealthy revision must fail'; exit 1; fi
[[ "$("${client[@]}" "$base/release-id.txt")" == "$second" && -f /srv/zhejiang-exam/.updates-paused ]]
"${client[@]}" -b "$scratch/cookie" "$base/api/wordbook" | jq -e '.items|length==2'
"${client[@]}" -b "$scratch/cookie" "$practice" | jq -e '.revision==1 and .sheet.answers["1"]=="B" and (.sheet.strokes|length)==1'
echo 'Verified checked promotion, read-only schema gate, paused rollback and persistent private data.'
