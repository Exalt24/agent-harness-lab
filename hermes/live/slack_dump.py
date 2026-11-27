"""Print what is in one channel, oldest first, with the author of each message.

    python slack_dump.py --channel C0FINANCE [--base http://127.0.0.1:8790]     # the Slack stand-in
    python slack_dump.py --real --channel C0CMD2CPZJP                           # a real workspace, bot token from the environment or the .env in HERMES_HOME
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path


def standin(base: str, channel: str) -> int:
    with urllib.request.urlopen(base + "/_test/state", timeout=30) as resp:
        state = json.loads(resp.read().decode())
    name = state["channels"].get(channel, "?")
    print(f"#{name} ({channel})")
    for m in state["messages"].get(channel, []):
        who = "Hermes bot" if m.get("bot_id") else m["user"]
        print(f"[{m['ts']}] {who}: {m['text']}")
    return 0


def real(channel: str) -> int:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
    import slack_cli

    bot_user = slack_cli.call("auth.test", {})["user_id"]
    info = slack_cli.call("conversations.info", {"channel": channel})["channel"]
    print(f"#{info['name']} ({channel})")
    messages = slack_cli.call("conversations.history", {"channel": channel, "limit": 100})["messages"]
    for m in sorted(messages, key=lambda m: float(m["ts"])):
        if m.get("subtype") == "channel_join":
            continue
        who = "Hermes bot" if m.get("user") == bot_user else m.get("user", m.get("bot_id", "?"))
        print(f"[{m['ts']}] {who}: {m['text']}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--channel", required=True)
    ap.add_argument("--base", default="http://127.0.0.1:8790")
    ap.add_argument("--real", action="store_true")
    args = ap.parse_args()
    return real(args.channel) if args.real else standin(args.base, args.channel)


if __name__ == "__main__":
    raise SystemExit(main())
