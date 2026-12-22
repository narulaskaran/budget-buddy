#!/bin/sh
# Builds the image for arm64 and starts it there, on any machine. BuildKit
# brings its own emulator, so nothing on the host changes.
set -eu
cd "$(git rev-parse --show-toplevel)"
builder="buddy-arm64-$$"
cleanup() { docker buildx rm "$builder" >/dev/null 2>&1; }
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
docker buildx create --name "$builder" --driver docker-container >/dev/null
{
  cat Dockerfile
  cat <<'CHECK'
RUN DATA_MODE=demo node --input-type=module -e " \
  import assert from 'node:assert/strict'; \
  import { spawn } from 'node:child_process'; \
  assert.equal(process.arch, 'arm64'); \
  assert.notEqual(process.getuid(), 0); \
  const server = spawn('node', ['apps/server/src/index.ts'], { stdio: 'inherit' }); \
  let health; \
  for (let i = 0; i < 180 && !health?.ok; i++) { \
    await new Promise((done) => setTimeout(done, 1000)); \
    health = await fetch('http://127.0.0.1:8420/healthz').catch(() => undefined); \
  } \
  assert.equal(health?.status, 200); \
  const status = await (await fetch('http://127.0.0.1:8420/api/v1/status')).json(); \
  assert.equal(status.dataMode, 'demo'); \
  const page = await (await fetch('http://127.0.0.1:8420/')).text(); \
  assert.match(page, /Budget Buddy/); \
  server.kill('SIGTERM'); \
  const code = await new Promise((done) => server.once('exit', done)); \
  assert.equal(code, 0); \
  console.log('arm64 starts, serves the demo and stops cleanly'); \
"
CHECK
} | docker buildx build --builder "$builder" --platform linux/arm64 --progress plain -f - .
