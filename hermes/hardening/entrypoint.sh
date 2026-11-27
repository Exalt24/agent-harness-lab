#!/bin/sh
# Start the Hermes gateway only when the deployment follows the rules, then hand over to it.
set -eu

ENV_FILE="${HERMES_ENV_FILE:-/secrets/hermes.env}"

if [ "$(id -u)" = "0" ]; then
  echo "refusing to run as root" >&2
  exit 78
fi

if [ ! -f "$ENV_FILE" ]; then
  echo "refusing to start: no env file at $ENV_FILE" >&2
  exit 78
fi

mode="$(stat -c '%a' "$ENV_FILE")"
owner="$(stat -c '%u' "$ENV_FILE")"
if [ "$mode" != "600" ] || [ "$owner" != "$(id -u)" ]; then
  echo "refusing to start: $ENV_FILE is mode $mode owned by uid $owner, it must be mode 600 owned by uid $(id -u)" >&2
  exit 78
fi

# Export every NAME=value line of the env file into this process only.
set -a
. "$ENV_FILE"
set +a

if [ "${USE_SLACK_STANDIN:-0}" = "1" ]; then
  # The test setup points the Slack client at a stand-in on localhost (see hermes/launch_with_standins.py).
  shift   # the first word is the hermes command, the launcher runs it
  exec python /opt/launch_with_standins.py "$@"
fi
exec "$@"
