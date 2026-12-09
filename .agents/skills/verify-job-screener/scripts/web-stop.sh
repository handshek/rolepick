#!/usr/bin/env bash
# Stops the server web-start.sh started, by PID: the worker holding our port (a child of our PID), then our PID.
# Never kills by name. Leaves the evidence folder alone. Usage: web-stop.sh
source "$(dirname "$0")/lib.sh"
[[ -f "$STATE_DIR/server.pid" ]] || { say "no verify server recorded; nothing to stop"; exit 0; }
PID="$(cat "$STATE_DIR/server.pid")"; PORT="$(cat "$STATE_DIR/server.port" 2>/dev/null || echo)"
[[ "$PORT" != "$OWNER_PORT" ]] || die "refusing to touch port $OWNER_PORT"
kids=()
if [[ -n "$PORT" ]]; then
  for w in $(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null || true); do
    # Only the worker our supervisor started: its parent is our PID.
    [[ "$(ps -o ppid= -p "$w" | tr -d ' ')" == "$PID" ]] && kids+=("$w")
  done
fi
for w in "${kids[@]:-}"; do [[ -n "$w" ]] && kill -TERM "$w" 2>/dev/null || true; done
kill -0 "$PID" 2>/dev/null && kill -TERM "$PID" 2>/dev/null || true
for _ in $(seq 1 20); do
  alive=0
  kill -0 "$PID" 2>/dev/null && alive=1
  for w in "${kids[@]:-}"; do [[ -n "$w" ]] && kill -0 "$w" 2>/dev/null && alive=1; done
  [[ $alive == 0 ]] && break
  sleep 0.25
done
for w in "$PID" "${kids[@]:-}"; do [[ -n "$w" ]] && kill -0 "$w" 2>/dev/null && kill -KILL "$w" 2>/dev/null || true; done
if [[ -n "$PORT" ]] && port_busy "$PORT"; then say "WARN  port $PORT still has a listener that isn't ours: $(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t | tr '\n' ' ')"; fi
EVID="$(cat "$STATE_DIR/evidence" 2>/dev/null || echo)"
rm -f "$STATE_DIR/server.pid" "$STATE_DIR/server.port" "$STATE_DIR/evidence"
say "stopped  PID $PID${kids[*]:+ and worker ${kids[*]}} on port ${PORT:-?}"
[[ -n "$EVID" ]] && say "evidence kept at $EVID"
exit 0
