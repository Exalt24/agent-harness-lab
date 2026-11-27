# A hardened Hermes gateway in a clean Linux container

[`hermes/hardening/test_hardening.sh`](../hermes/hardening/test_hardening.sh) builds an image, runs the Hermes gateway in it against the Slack stand-in and checks each rule below. The raw output of the last run is [`docs/test-runs/hermes-hardening.txt`](test-runs/hermes-hardening.txt).

```
cd hermes && bash hardening/test_hardening.sh
```

## The rules and the command that checks each

| Rule | How it is set | Check that ran |
|---|---|---|
| Not root | `USER hermes` (uid 10001, shell `/usr/sbin/nologin`) in [`hardening/Dockerfile`](../hermes/hardening/Dockerfile); the entrypoint exits 78 when it finds uid 0 | `docker exec hh-gw id -u` prints 10001; `docker run --user 0 ...` exits 78 |
| Secrets in an env file, mode 600, never in the repo or an image layer | The file is written into a Docker volume at run time (`install -m 600 -o 10001`), mounted read only at `/secrets`, and read by [`hardening/entrypoint.sh`](../hermes/hardening/entrypoint.sh), which exits 78 when the mode is not 600 or the owner is not the gateway user. No `-e` flag carries a token. The repository ignores `.env` and `*.env` | `stat -c "%a %u" /secrets/hermes.env` prints `600 10001`; `docker history --no-trunc` and `docker inspect` hold no `xoxb-` or `xapp-`; a mode 644 file, a missing file and a root run each exit 78; a write to the mounted file fails |
| Only the Slack bot scopes the agents use | The stand-in holds a token with `chat:write`, `channels:history`, `channels:read`, `im:history`, `im:read`, `im:write`, `app_mentions:read`, `users:read` and answers `missing_scope` for the rest, as Slack does | the gateway connected over Socket Mode with those eight, and no call it made was refused for a missing scope except the optional status line (`assistant:write`) |
| Software cannot be changed from inside | Hermes is a checkout of one pinned commit (`python:3.14-slim` base, installed with `uv sync --frozen` from Hermes' own lock file, because plain pip cannot resolve its pins and Hermes refuses a wheel build), the checkout and the virtualenv owned by root; `--read-only` root filesystem with a `/tmp` tmpfs and the data volume as the only writable places | `touch /opt/hermes/x` and `touch /usr/x` fail |
| Least privilege and limits | `--cap-drop ALL`, `--security-opt no-new-privileges`, `--memory 1g`, `--pids-limit 256` | set on the container, see `docker run` in the script |
| The gateway restarts after a crash | `--restart on-failure` and `tini` as process 1, so a killed gateway ends the container and Docker starts it again | `kill -9` of the gateway process: the restart count went to 1 and the stand-in saw a second Socket Mode connection |

## Reading the result

The last run printed `15 passed, 0 failed`: the checks above, plus the three refusals and the crash and reconnect. The crash line reads `restart count: 1, socket opens before/after: 1 / 2, sockets now: 1`. A rule that fails shows as a `FAIL` line with its name.

## What this does not cover

A real deployment also needs the real tokens written into the volume by whoever owns the Slack workspace, a firewall that allows only outbound HTTPS, log shipping, and a backup of the data volume (Hermes keeps its sessions and memory there). The test uses stand-in tokens and a stand-in Slack on localhost, so it shows the container rules work, not that a particular workspace is configured.
