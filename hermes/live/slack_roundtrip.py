"""Drive one person-to-agent round trip and print the raw record.

Two modes, the same checks.

Stand-in mode (default): a made-up person posts in a channel the Hermes gateway listens to, through the
Slack stand-in. The script polls the stand-in's message store until the bot has answered in that thread,
and prints the exchange and the Web API calls Hermes made.

    python slack_roundtrip.py --base http://127.0.0.1:8790 --channel C0GENERAL --user U0MAYA "question"

Real mode (--real): the gateway is connected to a real Slack workspace and a person types the message in
Slack. The script reads the channel through the Web API with the bot token (SLACK_BOT_TOKEN from the
environment or the .env in HERMES_HOME), waits for the first message from a person written after it
started, then waits for the bot's reply in that message's thread. A real workspace does not report which
Web API calls Hermes made, so the call counts are not printed; the reply being in the thread is the check.

    python slack_roundtrip.py --real --channel C0CHAT

Both modes exit 1 when no answer arrives in time.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from pathlib import Path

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


def real_roundtrip(channel: str, timeout: float) -> dict:
    """Wait for a person's message in a real channel, then for the bot's reply in its thread."""
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
    import slack_cli

    bot_user = slack_cli.call("auth.test", {})["user_id"]
    started = f"{time.time():.6f}"
    deadline = time.monotonic() + timeout
    person = None
    while time.monotonic() < deadline:
        history = slack_cli.call("conversations.history", {"channel": channel, "oldest": started, "limit": 20})["messages"]
        humans = [m for m in history if m.get("user") not in (None, bot_user) and not m.get("bot_id") and not m.get("subtype")]
        if humans:
            person = min(humans, key=lambda m: float(m["ts"]))
            break
        time.sleep(1)
    if person is None:
        raise SystemExit(f"no message from a person within {timeout:.0f} s")
    while time.monotonic() < deadline:
        replies = slack_cli.call("conversations.replies", {"channel": channel, "ts": person["ts"]})["messages"]
        answers = [m for m in replies if m.get("user") == bot_user and m["ts"] != person["ts"]]
        if answers:
            return {"sent_ts": person["ts"], "person": person, "answer": answers[-1], "bot_user": bot_user}
        time.sleep(1)
    raise SystemExit(f"no answer within {timeout:.0f} s of the person's message")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("text", nargs="?", default="")
    ap.add_argument("--real", action="store_true", help="read a real Slack workspace instead of the stand-in")
    ap.add_argument("--base", default="http://127.0.0.1:8790")
    ap.add_argument("--channel", default="C0GENERAL")
    ap.add_argument("--user", default="U0MAYA")
    ap.add_argument("--timeout", type=float, default=120)
    args = ap.parse_args()
    if args.real:
        result = real_roundtrip(args.channel, args.timeout)
        print(f"PERSON ({result['person']['user']} in {args.channel}): {result['person']['text']}")
        print(f"AGENT  ({result['bot_user']} in thread {result['sent_ts']}): {result['answer']['text']}")
        print("Real Slack workspace: the call counts are not reported by Slack.")
        return 0
    if not args.text:
        ap.error("the question text is required in stand-in mode")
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
