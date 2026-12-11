#!/bin/bash
# Daemon launcher for the Migration Agent.
# setsid + disown detach the Bun process from this shell's process group, so it
# survives SIGHUP and the shell exit.

set -u

DIR=/home/z/my-project/migration-agent
PIDFILE="$DIR/.migration-agent.pid"
LOGFILE="$DIR/migration-agent.log"
PORT="${PORT:-3100}"

if [ -f "$PIDFILE" ]; then
  OLD_PID="$(cat "$PIDFILE" 2>/dev/null || true)"
  if [ -n "${OLD_PID:-}" ]; then
    kill -TERM -- "-${OLD_PID}" 2>/dev/null || kill -TERM "${OLD_PID}" 2>/dev/null || true
    sleep 1
    kill -KILL -- "-${OLD_PID}" 2>/dev/null || kill -KILL "${OLD_PID}" 2>/dev/null || true
  fi
  rm -f "$PIDFILE"
fi

cd "$DIR" || exit 1
setsid env -i \
  PATH="$PATH" \
  HOME="$HOME" \
  PORT="$PORT" \
  bun run server.ts >> "$LOGFILE" 2>&1 &
PID=$!
echo "$PID" > "$PIDFILE"
disown "$PID" 2>/dev/null || true

echo "Launched Migration Agent (PID: $PID) on port $PORT with setsid + disown"

for _ in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    echo "READY: Migration Agent is running on http://localhost:$PORT"
    exit 0
  fi
  kill -0 "$PID" 2>/dev/null || {
    echo "FAIL: process $PID exited"
    tail -30 "$LOGFILE"
    exit 1
  }
  sleep 1
done

echo "FAIL: server did not become ready within 60s"
tail -30 "$LOGFILE"
exit 1
