#!/usr/bin/env bash
# Ubuntu ECS with systemd, Nginx and Node installed. Run once as root.
set -euo pipefail
[[ $EUID == 0 && $# -eq 2 ]] || { echo 'Usage: sudo deploy/bootstrap.sh DEPLOY_USER DOMAIN' >&2; exit 2; }
operator=$1
domain=$2
[[ "$operator" =~ ^[a-z_][a-z0-9_-]*$ && "$operator" != root && "$operator" != zhejiang-exam ]] || { echo "Choose a separate deployment user" >&2; exit 2; }
id "$operator" >/dev/null
[[ "$domain" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,}$ ]] || { echo 'Invalid domain' >&2; exit 2; }
cd "$(dirname "$0")"
node_bin=$(command -v node)
"$node_bin" -e 'const [major,minor]=process.versions.node.split(".").map(Number);if(major<22||major===23||(major===22&&minor<13))process.exit(1)'
[[ "$node_bin" != /root/* && "$node_bin" != /home/* ]] || { echo 'Install Node in a system-readable path' >&2; exit 1; }
command -v nginx >/dev/null
command -v jq >/dev/null
test -r "/etc/letsencrypt/live/$domain/fullchain.pem"
test -r "/etc/letsencrypt/live/$domain/privkey.pem"
id zhejiang-exam >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin zhejiang-exam
install -d -m 0755 -o "$operator" /srv/zhejiang-exam /srv/zhejiang-exam/releases
install -d -m 0711 -o root /etc/zhejiang-exam
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
sed "s|/usr/bin/node|$node_bin|g" zhejiang-exam.service > "$tmp/unit"
sed "s|/usr/bin/node|$node_bin|g" zhejiang-exam-schema.service > "$tmp/schema"
sed -e "s|DEPLOY_USER|$operator|g" -e "s|NODE_BIN_DIRECTORY|$(dirname "$node_bin")|g" zhejiang-exam-update.service > "$tmp/updater"
printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl restart zhejiang-exam, /usr/bin/systemctl start zhejiang-exam-schema\n' "$operator" > "$tmp/sudoers"
visudo -cf "$tmp/sudoers"
sed "s/exam.example.com/$domain/g" nginx.conf > "$tmp/nginx"
# Refuse to overwrite custom system configuration. Re-running with the same files is supported.
install_config() {
  if [[ -e "$2" ]] && ! cmp -s "$1" "$2"; then echo "Review existing $2 before installation" >&2; exit 1; fi
  install -m "${3:-0644}" "$1" "$2"
}
install_config "$tmp/unit" /etc/systemd/system/zhejiang-exam.service
install_config "$tmp/schema" /etc/systemd/system/zhejiang-exam-schema.service
install_config "$tmp/updater" /etc/systemd/system/zhejiang-exam-update.service
install_config zhejiang-exam-update.timer /etc/systemd/system/zhejiang-exam-update.timer
install -d -m 0755 /usr/local/libexec/zhejiang-exam
install_config release.sh /usr/local/libexec/zhejiang-exam/release.sh 0755
install_config auto-update.sh /usr/local/libexec/zhejiang-exam/auto-update.sh 0755
install_config "$tmp/sudoers" /etc/sudoers.d/zhejiang-exam-release 0440
install_config "$tmp/nginx" /etc/nginx/conf.d/zhejiang-exam.conf
nginx -t
systemctl daemon-reload
systemctl enable zhejiang-exam
systemctl enable nginx
systemctl reload-or-restart nginx
echo 'Install private environment files, run the schema checks and publish a release.'
