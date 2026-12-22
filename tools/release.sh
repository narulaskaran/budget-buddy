#!/bin/sh
set -eu
tmp=$(mktemp -d)
project="buddy-$(node -p 'crypto.randomUUID()')"
compose() {
  docker compose -p "$project" -f "$tmp/repo/docker-compose.yml" "$@"
}
cleanup() {
  # A second Ctrl-C must not interrupt cleanup, so detach it where possible.
  trap '' HUP INT TERM
  detach=
  if command -v setsid >/dev/null; then detach="setsid -w"; fi
  if [ -f "$tmp/repo/.env" ]; then
    $detach docker compose -p "$project" -f "$tmp/repo/docker-compose.yml" \
      down --volumes --rmi local
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
git clone --quiet --no-local . "$tmp/repo"
cd "$tmp/repo"
git log -1 --format='Checking %H'
sed -e '/^BIND_ADDRESS=/d' -e '/^PORT=/d' .env.example > .env
unset PORT BIND_ADDRESS DATA_VOLUME BACKUP_VOLUME COMPOSE_FILE
check_port() {
  compose config --format json | node -e '
    const ports = JSON.parse(require("fs").readFileSync(0)).services.app.ports
    require("node:assert/strict").deepEqual(
      ports.map(p => [p.host_ip, p.published, p.target]),
      [[process.argv[1], process.argv[2], 8420]])
  ' "$1" "$2"
}
# Check before starting so a regression cannot expose the test app.
check_port 127.0.0.1 8420
# A port other than 8420 proves that .env can't change the port inside the container.
echo PORT=18420 >> .env
export PORT=0
check_port 127.0.0.1 0
BIND_ADDRESS=127.0.0.2 PORT=18421 check_port 127.0.0.2 18421
compose up -d --wait --wait-timeout 60
id=$(compose ps -q app)
health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$id")
if [ "$health" != healthy ]; then
  echo "Expected healthy container, got '$health'" >&2
  exit 1
fi
endpoint=$(docker port "$id" 8420/tcp)
compose exec -T -w /app/packages/db app node -e '
  const assert=require("node:assert/strict")
  assert.notEqual(process.getuid(),0)
  const db=new (require("better-sqlite3"))(":memory:")
  assert.equal(db.prepare("SELECT 1").pluck().get(),1)
  db.close()
  console.log("SQLite OK, uid",process.getuid())'
node --input-type=module - "$endpoint" "$project" <<'JS'
import { execFileSync } from 'node:child_process'
import { connect } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
assert.match(process.argv[2], /^127\.0\.0\.1:[0-9]+$/)
const url='http://'+process.argv[2]
const health=await fetch(url+'/healthz')
assert.equal(health.status,200)
assert.deepEqual(await health.json(),{ok:true})
const page=await fetch(url)
assert.equal(page.status,200)
assert.match(await page.text(),/<title>Budget Buddy<\/title>/)
console.log(url, 'healthy, page served')
const socket = connect(Number(new URL(url).port), '127.0.0.1')
await once(socket, 'connect')
socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n')
execFileSync('docker', ['compose', '-p', process.argv[3], '-f', 'docker-compose.yml',
  'stop', '-t', '5', 'app'], {stdio:'inherit'})
socket.destroy()
JS
code=$(docker inspect -f '{{.State.ExitCode}}' "$id")
echo "Container exit code $code"
test "$code" = 0
echo "Clean shutdown"
