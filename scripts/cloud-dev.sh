#!/usr/bin/env bash
# Isolated MySQL test instance; generates separate application and migration credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
container=zhejiang-wordbook-mysql-v2
action=${1:-prepare}
port=${TEST_MYSQL_PORT:-3312}
docker_args=(--host=unix:///var/run/docker.sock)
# A test bootstrap always targets this container, including when invoked from an operator shell.
unset DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD DB_TLS DB_CA_FILE DB_SOCKET_PATH DB_SERVER_PUBLIC_KEY_FILE
unset MIGRATION_DB_USER MIGRATION_DB_PASSWORD JWT_SECRET NODE_ENV
umask 077
state_dir=.cloud-mysql
mkdir -p "$state_dir"
chmod 700 "$state_dir"
if [[ ! -e "$state_dir/container.env" ]]; then
  node --input-type=module - "$port" <<'JS'
import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
const token = () => randomBytes(32).toString('hex');
const app = token(), admin = token();
const dest = '.cloud-mysql/';
const shared = 'DB_HOST=127.0.0.1\nDB_PORT=' + process.argv[2] +
  '\nDB_NAME=zhejiang_exam_test\nDB_USER=exam_app\nDB_SERVER_PUBLIC_KEY_FILE=' + process.cwd() + '/' + dest + 'public_key.pem\n';
function write(name, data) { writeFileSync(dest+name, data, {flag:'wx', mode:0o600}); }
write('app.env', shared + 'DB_PASSWORD=' + app + '\nJWT_SECRET=' + token() + '\n');
write('migration.env', shared + 'MIGRATION_DB_USER=exam_migrator\nMIGRATION_DB_PASSWORD=' + admin + '\n');
write('init.sql', "CREATE USER 'exam_app'@'%' IDENTIFIED BY '" + app +
  "';\nGRANT SELECT,INSERT,UPDATE,DELETE ON zhejiang_exam_test.* TO 'exam_app'@'%';\n");
write('container.env', 'MYSQL_RANDOM_ROOT_PASSWORD=yes\nMYSQL_DATABASE=zhejiang_exam_test\nMYSQL_USER=exam_migrator\nMYSQL_PASSWORD=' + admin + '\n');
JS
fi
created=false
if ! docker "${docker_args[@]}" container inspect "$container" >/dev/null 2>&1; then
  created=true
  # docker cp keeps initialization readable by the image's mysql user while the host directory is private.
  docker "${docker_args[@]}" create --name "$container" -p "127.0.0.1:$port:3306" \
    -v "$container:/var/lib/mysql" --env-file "$state_dir/container.env" mysql:8.4 >/dev/null
  # The entrypoint drops privileges to mysql; the host directory is mode 0700.
  chmod 644 "$state_dir/init.sql"
  docker "${docker_args[@]}" cp "$state_dir/init.sql" "$container:/docker-entrypoint-initdb.d/01-accounts.sql"
  chmod 600 "$state_dir/init.sql"
fi
if [[ "$(docker "${docker_args[@]}" inspect --format '{{.State.Running}}' "$container")" != true ]]; then
  docker "${docker_args[@]}" start "$container" >/dev/null
fi
until docker "${docker_args[@]}" exec "$container" mysqladmin --protocol=tcp -h127.0.0.1 ping --silent >/dev/null 2>&1; do
  if (( SECONDS > 120 )); then echo 'MySQL startup timed out' >&2; exit 1; fi
  sleep 1
done
docker "${docker_args[@]}" cp "$container:/var/lib/mysql/public_key.pem" "$state_dir/public_key.pem"
case "$action" in
  bootstrap) ;;
  prepare)
    node --env-file="$state_dir/app.env" server/migrate.js --dry-run
    node --env-file="$state_dir/migration.env" server/migrate.js --apply
    exec node --env-file="$state_dir/app.env" server/migrate.js --verify ;;
  start|serve-test)
    if [[ "$action" == serve-test ]]; then export NODE_ENV=test HOST=127.0.0.1; fi
    if [[ "$created" == true ]]; then node --env-file="$state_dir/migration.env" server/migrate.js --apply; fi
    exec node --env-file="$state_dir/app.env" server/index.js ;;
  test)
    exec node --env-file="$state_dir/app.env" --test tests/api.test.js ;;
  *) echo 'Usage: scripts/cloud-dev.sh [prepare|start|test|serve-test]' >&2; exit 2 ;;
esac
