"""Print what is in one channel of the Slack stand-in, oldest first, with the author of each message.

    python slack_dump.py --channel C0FINANCE [--base http://127.0.0.1:8790]
"""
from __future__ import annotations

import argparse
import json
import urllib.request


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--channel", required=True)
    ap.add_argument("--base", default="http://127.0.0.1:8790")
    args = ap.parse_args()
    with urllib.request.urlopen(args.base + "/_test/state", timeout=30) as resp:
        state = json.loads(resp.read().decode())
    name = state["channels"].get(args.channel, "?")
    print(f"#{name} ({args.channel})")
    for m in state["messages"].get(args.channel, []):
        who = "Hermes bot" if m.get("bot_id") else m["user"]
        print(f"[{m['ts']}] {who}: {m['text']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
