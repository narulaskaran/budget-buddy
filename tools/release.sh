#!/bin/sh
set -eu
tmp=$(mktemp -d)
project="buddy-$(node -p 'crypto.randomUUID()')"
compose() {
  docker compose -p "$project" -f "$tmp/repo/docker-compose.yml" "$@"
}
cleanup() {
  if [ -f "$tmp/repo/.env" ]; then
    compose down --volumes --rmi local
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
git clone --quiet --no-local . "$tmp/repo"
cd "$tmp/repo"
git log -1 --format='Checking %H'
cp .env.example .env
export PORT=0
unset BIND_ADDRESS DATA_VOLUME BACKUP_VOLUME COMPOSE_FILE
compose up -d --wait --wait-timeout 60
endpoint=$(compose port app 8420)
case "$endpoint" in
  127.0.0.1:*) ;;
  *) echo "Unexpected binding $endpoint" >&2; exit 1 ;;
esac
node --input-type=module - "$endpoint" <<'JS'
import assert from 'node:assert/strict'
const url='http://'+process.argv[2]
const health=await fetch(url+'/healthz')
assert.equal(health.status,200)
assert.deepEqual(await health.json(),{ok:true})
const page=await fetch(url)
assert.equal(page.status,200)
assert.match(await page.text(),/<title>Budget Buddy<\/title>/)
console.log(url, 'healthy, page served')
JS
compose exec -T -w /app/packages/db app node -e '
  const assert=require("node:assert/strict")
  assert.notEqual(process.getuid(),0)
  const db=new (require("better-sqlite3"))(":memory:")
  assert.equal(db.prepare("SELECT 1").pluck().get(),1)
  db.close()
  console.log("SQLite OK, uid",process.getuid())'
id=$(compose ps -q app)
compose stop -t 5 app
test "$(docker inspect -f '{{.State.ExitCode}}' "$id")" = 0
echo "Clean shutdown"
