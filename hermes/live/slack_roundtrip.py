"""Drive one person-to-agent round trip through the Slack stand-in and print the raw record.

A made-up person posts in a channel the Hermes gateway listens to. This script then polls the
stand-in's message store until the bot has answered in that thread, and prints the exchange and
the Web API calls Hermes made. It exits 1 when no answer arrives in time.

    python slack_roundtrip.py --base http://127.0.0.1:8790 --channel C0GENERAL --user U0MAYA "question"
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request

BOT_USER = "U0HERMES"


def http(method: str, url: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode())


def roundtrip(base: str, channel: str, user: str, text: str, timeout: float) -> dict:
    sent = http("POST", f"{base}/_test/say", {"channel": channel, "user": user, "text": text})
    if not sent.get("delivered"):
        raise SystemExit("the stand-in has no socket to deliver to: is the gateway connected?")
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        state = http("GET", f"{base}/_test/state")
        answers = [m for m in state["messages"][channel] if m["user"] == BOT_USER and m.get("thread_ts") == sent["ts"]]
        if answers:
            return {"sent_ts": sent["ts"], "answer": answers[-1], "state": state}
        time.sleep(0.5)
    raise SystemExit(f"no answer within {timeout:.0f} s")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("text")
    ap.add_argument("--base", default="http://127.0.0.1:8790")
    ap.add_argument("--channel", default="C0GENERAL")
    ap.add_argument("--user", default="U0MAYA")
    ap.add_argument("--timeout", type=float, default=120)
    args = ap.parse_args()
    result = roundtrip(args.base, args.channel, args.user, args.text, args.timeout)
    state = result["state"]
    print(f"PERSON ({args.user} in {args.channel}): {args.text}")
    print(f"AGENT  (in thread {result['sent_ts']}): {result['answer']['text']}")
    methods = [c["method"] for c in state["calls"]]
    counts = {m: methods.count(m) for m in dict.fromkeys(methods)}
    print("Slack Web API calls the gateway made:", json.dumps(counts))
    print("Socket Mode envelopes acknowledged:", len(state["acks"]))
    failed = [c for c in state["calls"] if c.get("error")]
    failures = {f"{m} ({e})": sum(1 for c in failed if (c["method"], c["error"]) == (m, e)) for m, e in dict.fromkeys((c["method"], c["error"]) for c in failed)}
    print("Calls the stand-in refused:", json.dumps(failures) if failures else "none")
    return 0


if __name__ == "__main__":
    sys.exit(main())
