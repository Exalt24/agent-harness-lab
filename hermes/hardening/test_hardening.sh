#!/bin/bash
# Build the hardened image, run the gateway in it against the Slack stand-in and check each rule.
# Run from the hermes folder:  bash hardening/test_hardening.sh
# Needs Docker. It leaves nothing behind: containers, volumes and the image are removed at the end.
set -u
export MSYS_NO_PATHCONV=1   # Git Bash on Windows would otherwise rewrite the container paths
cd "$(dirname "$0")/.."
HERE="$(pwd -W 2>/dev/null || pwd)"
IMG=hermes-hardened
SCOPES="chat:write,channels:history,channels:read,im:history,im:read,im:write,app_mentions:read,users:read"
pass=0; fail=0
check() { if eval "$2"; then echo "PASS  $1"; pass=$((pass+1)); else echo "FAIL  $1"; fail=$((fail+1)); fi; }
cleanup() {
  docker rm -f hh-gw hh-slack hh-neg >/dev/null 2>&1
  docker volume rm hh-secrets hh-data hh-bad >/dev/null 2>&1
}
cleanup
trap cleanup EXIT

echo "== build"
docker build -q -f hardening/Dockerfile -t $IMG . >/dev/null || { echo "build failed"; exit 1; }

echo "== the Slack stand-in, holding a token with only the scopes the bot needs"
docker run -d --name hh-slack -v "$HERE/standins:/app:ro" python:3.12-slim \
  sh -c "pip install -q aiohttp 2>/dev/null && python /app/slack_standin.py --port 8790 --scopes $SCOPES" >/dev/null
standin() { docker exec hh-slack python -c "import json,urllib.request;print(urllib.request.urlopen('http://127.0.0.1:8790/_test/state').read().decode())" 2>/dev/null; }
for i in $(seq 1 40); do standin >/dev/null && break; sleep 1; done

echo "== env file: mode 600, owned by uid 10001, written into a volume at run time (never in the image or the repo)"
docker volume create hh-secrets >/dev/null; docker volume create hh-data >/dev/null; docker volume create hh-bad >/dev/null
docker run --rm -v hh-secrets:/v python:3.12-slim sh -c '
  install -m 600 -o 10001 -g 10001 /dev/null /v/hermes.env
  printf "SLACK_BOT_TOKEN=%s-container-standin\nSLACK_APP_TOKEN=%s-container-standin\nSLACK_ALLOWED_USERS=U0MAYA\nUSE_SLACK_STANDIN=1\nSLACK_API_BASE=http://127.0.0.1:8790/api/\n" xoxb xapp > /v/hermes.env'
docker run --rm -v hh-bad:/v python:3.12-slim sh -c '
  install -m 644 -o 10001 -g 10001 /dev/null /v/hermes.env; echo SLACK_BOT_TOKEN=xoxb-x > /v/hermes.env'

echo "== the gateway: unprivileged, read only root, no capabilities, memory and process limits, restarts on a crash"
docker run -d --name hh-gw --network container:hh-slack --read-only --tmpfs /tmp -e HOME=/data \
  --cap-drop ALL --security-opt no-new-privileges --memory 1g --pids-limit 256 --restart on-failure \
  -v hh-secrets:/secrets:ro -v hh-data:/data $IMG >/dev/null
for i in $(seq 1 90); do standin | grep -q '"sockets": 1' && break; sleep 2; done

check "the gateway runs as uid 10001, not root" '[ "$(docker exec hh-gw id -u)" = "10001" ]'
check "the login shell of that user is nologin" '[ "$(docker exec hh-gw getent passwd hermes | cut -d: -f7)" = "/usr/sbin/nologin" ]'
check "the env file is mode 600 owned by uid 10001" '[ "$(docker exec hh-gw stat -c "%a %u" /secrets/hermes.env)" = "600 10001" ]'
check "the env file is mounted read only" '! docker exec hh-gw sh -c "echo x >> /secrets/hermes.env" 2>/dev/null'
check "the image layers hold no token" '! docker history --no-trunc $IMG | grep -q "xoxb-\|xapp-"'
check "the container config holds no token (the entrypoint reads the file, no -e flag)" '! docker inspect hh-gw --format "{{json .Config.Env}}" | grep -q "xoxb-\|xapp-"'
check "the Hermes checkout cannot be written by the gateway user" '! docker exec hh-gw sh -c "touch /opt/hermes/x" 2>/dev/null'
check "the root filesystem is read only" '! docker exec hh-gw sh -c "touch /usr/x" 2>/dev/null'
check "the gateway connected to Slack over Socket Mode" 'standin | grep -q "\"sockets\": 1"'
check "no call failed for a missing scope except the optional status line (assistant:write)" \
  '! standin | python -c "import sys,json;d=json.load(sys.stdin);bad=[c[\"method\"] for c in d[\"calls\"] if c.get(\"error\")==\"missing_scope\" and c[\"method\"]!=\"agents.sessions.setStatus\"];print(bad);sys.exit(0 if bad else 1)"'

echo "== crash: kill -9 the gateway process, the container must come back and reconnect"
before=$(standin | python -c "import sys,json;print(sum(1 for c in json.load(sys.stdin)['calls'] if c['method']=='apps.connections.open'))")
docker exec hh-gw python -c "
import os, signal
for pid in filter(str.isdigit, os.listdir('/proc')):
    try:
        if b'launch_with_standins' in open(f'/proc/{pid}/cmdline','rb').read(): os.kill(int(pid), signal.SIGKILL)
    except OSError: pass"
for i in $(seq 1 90); do
  n=$(docker inspect hh-gw --format '{{.RestartCount}}' 2>/dev/null)
  after=$(standin | python -c "import sys,json;d=json.load(sys.stdin);print(sum(1 for c in d['calls'] if c['method']=='apps.connections.open'), d['sockets'])")
  [ "${n:-0}" -ge 1 ] && [ "${after##* }" = "1" ] && [ "${after%% *}" -gt "$before" ] && break; sleep 2
done
echo "restart count: $(docker inspect hh-gw --format '{{.RestartCount}}'), socket opens before/after: $before / ${after%% *}, sockets now: ${after##* }"
check "the container restarted after the crash" '[ "$(docker inspect hh-gw --format "{{.RestartCount}}")" -ge 1 ]'
check "the gateway opened a new Socket Mode connection" '[ "${after%% *}" -gt "$before" ] && [ "${after##* }" = "1" ]'

echo "== the entrypoint refuses a bad deployment"
docker run --name hh-neg --rm -v hh-bad:/secrets:ro $IMG 2>&1 | tail -1
check "an env file of mode 644 is refused" '[ "$(docker run --rm -v hh-bad:/secrets:ro $IMG >/dev/null 2>&1; echo $?)" = "78" ]'
check "no env file at all is refused" '[ "$(docker run --rm $IMG >/dev/null 2>&1; echo $?)" = "78" ]'
check "running as root is refused" '[ "$(docker run --rm --user 0 -v hh-secrets:/secrets:ro $IMG >/dev/null 2>&1; echo $?)" = "78" ]'

echo "== $pass passed, $fail failed"
[ "$fail" = "0" ]
