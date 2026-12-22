#!/bin/sh
set -eu
tmp=$(mktemp -d)
project="buddy-$(node -p 'crypto.randomUUID()')"
compose() {
  docker compose -p "$project" -f "$tmp/repo/docker-compose.yml" "$@"
}
project_lan="${project}-lan"
bind_project="${project}-bind"
warn_id=
cleanup() {
  # A second Ctrl-C must not interrupt cleanup, so detach it where possible.
  trap '' HUP INT TERM
  set +e
  detach=
  if command -v setsid >/dev/null; then detach="setsid -w"; fi
  if [ -n "$warn_id" ]; then
    docker rm -f "$warn_id" >/dev/null 2>&1
  fi
  if [ -f "$tmp/repo/.env" ]; then
    $detach docker compose -p "$project" -f "$tmp/repo/docker-compose.yml" \
      down --volumes --rmi local --remove-orphans
    $detach docker compose -p "$project_lan" -f "$tmp/repo/docker-compose.yml" \
      down --volumes --rmi local --remove-orphans
    $detach docker compose -p "${project}-demo" -f "$tmp/repo/docker-compose.yml" \
      down --volumes --rmi local --remove-orphans
    $detach docker compose -p "$bind_project" -f "$tmp/repo/docker-compose.yml" \
      down --volumes --rmi local --remove-orphans
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
git clone --quiet --no-local . "$tmp/repo"
cd "$tmp/repo"
git log -1 --format='Checking %H'
printf 'services:\n  app:\n    environment:\n      DATA_MODE: demo\n' > "$tmp/demo.yml"
sed -e '/^BIND_ADDRESS=/d' -e '/^PORT=/d' -e '/^ALLOWED_HOSTS=/d' .env.example > .env
echo ALLOWED_HOSTS=budget.test >> .env
unset PORT BIND_ADDRESS DATA_MODE DATA_VOLUME BACKUP_VOLUME COMPOSE_FILE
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
import http from 'node:http'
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
function request(path, method='GET', headers={}) {
  const target=new URL(url)
  return new Promise((resolve, reject) => {
    const req=http.request({hostname:target.hostname, port:target.port, path, method, headers}, res => {
      const chunks=[]
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({status:res.statusCode, headers:res.headers, body:Buffer.concat(chunks).toString()}))
    })
    req.on('error', reject)
    req.end()
  })
}
async function checkAccess(label) {
  const host=new URL(url).host
  assert.equal((await request('/healthz','GET',{host:'localhost'})).status,200)
  assert.equal((await request('/healthz','GET',{host:'budget.test'})).status,200)
  assert.equal((await request('/healthz','GET',{host:'example.com'})).status,403)
  assert.equal((await request('/healthz','GET',{host:'8.8.8.8'})).status,403)
  const reload=await request('/budgets','GET',{accept:'text/html'})
  assert.equal(reload.status,200)
  assert.match(reload.body,/<title>Budget Buddy<\/title>/)
  assert.equal((await request('/api/v1/missing','GET',{accept:'text/html'})).status,404)
  assert.equal((await request('/missing.js','GET',{accept:'text/html'})).status,404)
  for (const headers of [{}, {origin:'null'}, {origin:'https://'+host}, {origin:'http://evil.test'}, {origin:'http://localhost:1'}]) {
    assert.equal((await request('/api/v1/status','POST',headers)).status,403, label+' origin '+JSON.stringify(headers))
  }
  const write=await request('/api/v1/status','POST',{origin:new URL(url).origin})
  assert.notEqual(write.status,403)
  const sample=await request('/api/v1/status')
  assert.equal(sample.status,200)
  assert.equal(sample.headers['access-control-allow-origin'],undefined)
  assert.equal(sample.headers['x-frame-options'],'DENY')
  assert.match(sample.headers['content-security-policy']||'',/frame-ancestors 'none'/)
  const status=JSON.parse(sample.body)
  assert.equal(typeof status.secretKeySet,'boolean')
  assert.equal('secretKey' in status,false)
  console.log(label,'access rules ok')
}
await checkAccess('host')
// The server made today's backup as it started; Settings can ask for another.
const post=await request('/api/v1/backups','POST',{origin:new URL(url).origin})
assert.equal(post.status,200)
const backups=JSON.parse(post.body)
assert.equal(backups.folder,'/backups/budget-buddy.db')
assert.equal(backups.lastAttempt.ok,true)
assert.equal(backups.warning,null)
assert.ok(backups.items.length>=1 && backups.items[0].sizeBytes>0)
console.log('backups API ok')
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

# Access rules from another container on the compose network, then from another host address.
compose up -d --wait --wait-timeout 60
compose run --rm -T --no-deps --entrypoint node app --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { lookup } from 'node:dns/promises'
import http from 'node:http'
const { address } = await lookup('app')
assert.match(address, /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/)
function request(host, path, method='GET', headers={}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: address, port: 8420, path, method, headers: { host, ...headers } }, res => {
      const chunks=[]
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }))
    })
    req.on('error', reject)
    req.end()
  })
}
assert.equal((await request(address+':8420','/healthz')).status, 200)
assert.equal((await request('localhost','/healthz')).status, 200)
assert.equal((await request('example.com','/healthz')).status, 403)
assert.equal((await request(address+':8420','/api/v1/status','POST')).status, 403)
assert.equal((await request(address+':8420','/api/v1/status','POST',{origin:'http://'+address+':8420'})).status !== 403, true)
const page = await request(address+':8420','/budgets','GET',{accept:'text/html'})
assert.equal(page.status, 200)
console.log('another container access rules ok', address)
JS

# Bind a second project to another loopback address and probe it from the host.
BIND_ADDRESS=127.0.0.2 PORT=0 docker compose -p "$project_lan" -f docker-compose.yml up -d --wait --wait-timeout 60
lan_id=$(docker compose -p "$project_lan" -f docker-compose.yml ps -q app)
lan=$(docker port "$lan_id" 8420/tcp)
node --input-type=module - "$lan" <<'JS'
import assert from 'node:assert/strict'
import http from 'node:http'
assert.match(process.argv[2], /^127\.0\.0\.2:[0-9]+$/)
const [hostname, port] = process.argv[2].split(':')
function request(host, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, path, headers: { host } }, res => {
      res.resume()
      res.on('end', () => resolve(res.statusCode))
    })
    req.on('error', reject)
    req.end()
  })
}
assert.equal(await request('127.0.0.2:'+port, '/healthz'), 200)
assert.equal(await request('example.com', '/healthz'), 403)
console.log('another host address access rules ok', process.argv[2])
JS
docker compose -p "$project_lan" -f docker-compose.yml down --volumes

# Warning when BIND_ADDRESS is 0.0.0.0, without publishing on every interface.
warn_id=$(compose run -d --no-deps -e BIND_ADDRESS=0.0.0.0 -e DATA_DIR=/tmp/warn-data -e BACKUP_DIR=/tmp/warn-backups app | tail -n 1)
warn_wait=0
while [ "$warn_wait" -lt 50 ]; do
  docker logs "$warn_id" >"$tmp/warn.log" 2>&1 || true
  if grep -q 'without authentication' "$tmp/warn.log"; then
    break
  fi
  warn_wait=$((warn_wait + 1))
  sleep 0.2
done
grep 'without authentication' "$tmp/warn.log"
docker stop -t 5 "$warn_id" >/dev/null
docker rm "$warn_id" >/dev/null
warn_id=
compose stop -t 5 app
echo "0.0.0.0 warning ok"
# Demo data, built before the health check passes, in its own database.
demo_project="${project}-demo"
PORT=0 docker compose -p "$demo_project" -f docker-compose.yml -f "$tmp/demo.yml" up -d --wait --wait-timeout 60
demo_id=$(docker compose -p "$demo_project" -f docker-compose.yml ps -q app)
node --input-type=module - "$(docker port "$demo_id" 8420/tcp)" <<'JS'
import assert from 'node:assert/strict'
const url='http://'+process.argv[2]
const get=async path=>(await fetch(url+path)).json()
const status=await get('/api/v1/status')
assert.equal(status.dataMode,'demo')
// Last month's internet and phone bills, the same on any day.
const last=new Date(status.today.slice(0,7)+'-01T00:00:00Z')
last.setUTCMonth(last.getUTCMonth()-1)
const month=await get('/api/v1/months/'+last.toISOString().slice(0,7))
const groups=await get('/api/v1/category-groups')
const id=groups.items.flatMap(g=>g.categories).find(c=>c.name==='Internet and phone').id
assert.equal(month.categories.find(c=>c.categoryId===id).netSpendCents,11700)
console.log('demo data ok')
JS
docker compose -p "$demo_project" -f docker-compose.yml exec -T app test ! -e /data/budget-buddy.db
docker compose -p "$demo_project" -f docker-compose.yml down --volumes

# Folders of the host in place of the volumes, then one the app can't write to.
mkdir "$tmp/data" "$tmp/backups"
chmod 777 "$tmp/data" "$tmp/backups"
bind() {
  DATA_VOLUME="$tmp/data" BACKUP_VOLUME="$tmp/backups" PORT=0 \
    docker compose -p "$bind_project" -f docker-compose.yml "$@"
}
bind up -d --wait --wait-timeout 60
test -s "$tmp/data/budget-buddy.db"
test -n "$(ls "$tmp/backups/budget-buddy.db")"
bind down
# The files belong to the container's user, who may not be this one.
bind run --rm -T --no-deps app sh -ec 'rm -rf /data/* /backups/*'
chmod 555 "$tmp/data"
if bind run --rm -T --no-deps app >"$tmp/result" 2>&1; then exit 1; fi
grep 'DATA_VOLUME' "$tmp/result"
bind down --volumes
echo "Host folders ok"
echo "Public peer refusal is best effort and is covered by unit tests; Docker hides the real source address."

run() {
  compose run --rm -T --no-deps app "$@"
}
cli() {
  run node apps/server/src/index.ts "$@"
}
checksum() {
  run sha256sum /data/budget-buddy.db
}
run node --input-type=module - <<'JS'
import assert from 'node:assert/strict'
import {start,migrations} from './packages/db/src/storage.ts'
import {credentials} from './packages/db/src/secrets.ts'
const store=start({file:'/data/budget-buddy.db',backups:'/backups'})
const {db,key}=store
assert.equal(db.pragma("user_version",{simple:true}),migrations().length)
const id=db.prepare("INSERT INTO connections(environment) VALUES('mock') RETURNING id").pluck().get()
credentials(db,key).commit(id,'fake-release-access')
const account=db.prepare("INSERT INTO accounts(kind,balance_cents) VALUES('checking',123456) RETURNING id").pluck().get()
db.prepare("INSERT INTO transactions(account_id,date,amount_cents,merchant) VALUES(?,'2026-03-01',-4321,'Corner shop')").run(account)
store.close()
console.log("Migrated and saved mock connection")
JS
output=$(cli key)
saved=$(printf '%s\n' "$output" | head -1)
code=$(printf '%s\n' "$output" | sed -n 's/^Check code: //p')
test "${#code}" = 8
file=$(cli backup)
case "$file" in /backups/budget-buddy.db/*.db) ;; *) exit 1 ;; esac
run sh -ec 'rm -f /data/budget-buddy.db* /data/secret.key'
# Supply the key through the disposable env file, never the command line or logs.
sed -i '/^SECRET_KEY=/d' .env
echo "SECRET_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" >> .env
if cli restore "$file" >"$tmp/result" 2>&1; then exit 1; fi
grep 'Wrong encryption key' "$tmp/result"
sed -i '/^SECRET_KEY=/d' .env
printf 'SECRET_KEY=%s\n' "$saved" >> .env
cli restore "$file"
test "$(cli key)" = "$output"
run node --input-type=module - <<'JS'
import assert from 'node:assert/strict'
import {start} from './packages/db/src/storage.ts'
import {credentials} from './packages/db/src/secrets.ts'
const store=start({file:'/data/budget-buddy.db',backups:'/backups',secret:process.env.SECRET_KEY})
const id=store.db.prepare("SELECT id FROM connections").pluck().get()
assert.equal(credentials(store.db,store.key).accessToken(id),'fake-release-access')
assert.equal(store.db.prepare("SELECT sum(amount_cents) FROM v_ledger_lines").pluck().get(),-4321)
assert.equal(store.db.prepare("SELECT sum(balance_cents) FROM accounts").pluck().get(),123456)
store.close()
console.log("Backup, wipe, restore and token decryption OK")
JS
before=$(checksum)
next=$(printf '%04d' "$(find packages/db/migrations -name '*.sql' | wc -l)")
printf 'DROP TABLE access_tokens; INVALID SQL;\n' > "$tmp/broken.sql"
if compose run --rm -T --no-deps -v "$tmp/broken.sql:/app/packages/db/migrations/${next}_broken.sql:ro" app >"$tmp/result" 2>&1; then exit 1; fi
grep 'Migration .*broken.sql failed' "$tmp/result"
test "$(checksum)" = "$before"
echo "Broken migration refused, database unchanged"

# A damaged backup, a read-only folder and a full disk: each says so plainly and
# leaves the database as it was.
before=$(checksum)
run sh -ec 'head -c 8192 "$1" > /backups/damaged.db' sh "$file"
if cli restore /backups/damaged.db >"$tmp/result" 2>&1; then exit 1; fi
grep 'damaged and was not restored' "$tmp/result"
mkdir "$tmp/read-only"
if compose run --rm -T --no-deps -v "$tmp/read-only:/read-only:ro" -e BACKUP_DIR=/read-only app node apps/server/src/index.ts backup >"$tmp/result" 2>&1; then exit 1; fi
grep 'Check directory permissions' "$tmp/result"
test "$(checksum)" = "$before"
image=$(docker inspect -f '{{.Image}}' "$id")
docker run --rm -i --network none --tmpfs /full:size=64k,mode=1777 "$image" node --input-type=module - <<'JS'
import assert from 'node:assert/strict'
import {start} from './packages/db/src/storage.ts'
const store=start({file:'/tmp/full/budget-buddy.db',backups:'/full'})
await assert.rejects(store.backup(),/free disk space/)
const list=store.backups()
assert.match(list.lastAttempt.message,/disk is full/)
assert.deepEqual(list.items,[])
assert.equal(store.db.pragma('integrity_check',{simple:true}),'ok')
store.db.exec("INSERT INTO accounts(kind) VALUES('cash')")
store.close()
console.log('Full disk refused clearly, database still writable')
JS
echo "Damaged backup and read-only folder refused, database unchanged"

# Every earlier schema upgrades with the same totals, inside the shipped image.
run node packages/db/rehearse-upgrade.ts
