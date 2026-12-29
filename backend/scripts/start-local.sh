#!/usr/bin/env bash
set -eu

api_pid=
worker_pid=
stop() {
  for pid in "$api_pid" "$worker_pid"; do
    if [[ -n "$pid" ]]; then kill -TERM "$pid" 2>/dev/null || true; fi
  done
  wait || true
}
trap stop EXIT
trap 'exit 0' INT TERM

node src/index.js &
api_pid=$!
node src/resume-worker.js &
worker_pid=$!
wait -n "$api_pid" "$worker_pid"
