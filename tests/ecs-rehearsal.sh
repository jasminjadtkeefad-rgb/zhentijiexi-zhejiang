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
./deploy/release.sh publish "$second"
[[ "$("${client[@]}" "$base/release-id.txt")" == "$second" ]]
./deploy/release.sh rollback "$first"
[[ "$("${client[@]}" "$base/release-id.txt")" == "$first" ]]
"${client[@]}" -b "$scratch/cookie" "$base/api/wordbook" | jq -e '.items[0].word=="release"'
"${client[@]}" -b "$scratch/cookie" "$base/api/settings" | jq -e '.pos=="on"'
echo 'Verified Nginx HTTPS, systemd, atomic publish, rollback and persisted private data.'
