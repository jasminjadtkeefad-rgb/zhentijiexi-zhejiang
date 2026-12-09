#!/usr/bin/env bash
# Disposable Codex Cloud database. Local development uses the existing MySQL and .env.
set -euo pipefail
cd "$(dirname "$0")/.."
container=zhejiang-wordbook-mysql
action=${1:-prepare}
docker_args=(--host=unix:///var/run/docker.sock)

if ! docker "${docker_args[@]}" container inspect "$container" >/dev/null 2>&1; then
  docker "${docker_args[@]}" run -d --name "$container" \
    -p 127.0.0.1:3307:3306 -v "$container:/var/lib/mysql" \
    -e MYSQL_RANDOM_ROOT_PASSWORD=yes -e MYSQL_DATABASE=zhejiang_exam_test \
    -e MYSQL_USER=exam_app -e MYSQL_PASSWORD=local-development-only mysql:8.4
elif [[ "$(docker "${docker_args[@]}" inspect --format '{{.State.Running}}' "$container")" != true ]]; then
  docker "${docker_args[@]}" start "$container" >/dev/null
fi

until docker "${docker_args[@]}" exec "$container" mysqladmin --protocol=tcp -h127.0.0.1 ping --silent >/dev/null 2>&1; do
  if (( SECONDS > 90 )); then
    echo 'MySQL did not become ready within 90 seconds.' >&2
    exit 1
  fi
  sleep 1
done

env_file=.env.cloud
key_file=/tmp/zhejiang-wordbook-mysql.pub
docker "${docker_args[@]}" cp "$container:/var/lib/mysql/public_key.pem" "$key_file"
if [[ ! -e "$env_file" ]]; then
  (
    umask 077
    cat > "$env_file" <<CONFIG
NODE_ENV=development
HOST=127.0.0.1
PORT=3000
DB_HOST=127.0.0.1
DB_PORT=3307
DB_NAME=zhejiang_exam_test
DB_USER=exam_app
DB_PASSWORD=local-development-only
DB_SERVER_PUBLIC_KEY_FILE=$key_file
JWT_SECRET=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(48).toString("base64url"))')
CONFIG
  )
fi

node --env-file="$env_file" server/migrate.js
case "$action" in
  prepare) ;;
  start) exec node --env-file="$env_file" server/index.js ;;
  test) exec node --env-file="$env_file" --test tests/api.test.js ;;
  *) echo 'Usage: scripts/cloud-dev.sh [prepare|start|test]' >&2; exit 2 ;;
esac
