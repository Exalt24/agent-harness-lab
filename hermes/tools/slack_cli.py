"""A small Slack Web API client for Hermes skills: read a channel, post a message, list channels.

Standard library only, so a skill can call it from the terminal tool with no install. The address
is https://slack.com/api/ unless SLACK_API_BASE is set (the tests and the demo set it to a local
stand-in). The bot token comes from SLACK_BOT_TOKEN, or from the .env in HERMES_HOME. Only the
bot scopes the skills use are needed: channels:history to read, chat:write to post.

    python slack_cli.py history C0CLIENTS --limit 20
    python slack_cli.py post C0FOLLOWUP "text"
    python slack_cli.py post C0FINANCE - <<'EOF'      # text from stdin, so the shell leaves dollar signs alone
    python slack_cli.py channels
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def env_value(name: str) -> str:
    """The variable from the environment, else from the .env in HERMES_HOME (a terminal tool may not pass the environment on)."""
    value = os.environ.get(name, "")
    if value:
        return value
    home = os.environ.get("HERMES_HOME")
    if home and (Path(home) / ".env").is_file():
        for line in (Path(home) / ".env").read_text(encoding="utf-8").splitlines():
            if line.startswith(name + "="):
                return line.split("=", 1)[1].strip()
    return ""


def load_token() -> str:
    token = env_value("SLACK_BOT_TOKEN")
    if not token:
        sys.exit("SLACK_BOT_TOKEN is not set")
    return token.split(",")[0].strip()


def call(method: str, params: dict, token: str | None = None, base: str | None = None) -> dict:
    base = (base or env_value("SLACK_API_BASE") or "https://slack.com/api/").rstrip("/") + "/"
    req = urllib.request.Request(
        base + method,
        data=urllib.parse.urlencode(params).encode(),
        headers={"Authorization": f"Bearer {token or load_token()}", "Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        raise SystemExit(f"slack {method}: HTTP {e.code}") from e
    if not body.get("ok"):
        raise SystemExit(f"slack {method}: {body.get('error', 'unknown_error')}")
    return body


CHANNEL_ID = re.compile(r"[CGD][A-Z0-9]{4,}")
BRACKET_ID = re.compile(r"<(U[A-Z0-9]{4,})>")
MEMBER_ID = re.compile(r"(?<![<\w])@(U[A-Z0-9]{4,})\b")


def mention_ids(text: str) -> str:
    """Slack only notifies a person for <@U...>. A bare @U... or a <U...> typed by a model is turned into that form."""
    return BRACKET_ID.sub(r"<@\1>", MEMBER_ID.sub(r"<@\1>", text))


def render_history(messages: list[dict]) -> str:
    """Oldest first, one line per message, with the thread marker and who wrote it."""
    lines = []
    for m in sorted(messages, key=lambda m: float(m["ts"])):
        who = m.get("user", m.get("bot_id", "?"))
        reply = " (reply)" if m.get("thread_ts") and m["thread_ts"] != m["ts"] else ""
        lines.append(f"[{m['ts']}] {who}{reply}: {m.get('text', '')}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    h = sub.add_parser("history")
    h.add_argument("channel")
    h.add_argument("--limit", type=int, default=20)
    p = sub.add_parser("post")
    p.add_argument("channel")
    p.add_argument("text")
    p.add_argument("--thread-ts")
    sub.add_parser("channels")
    args = ap.parse_args(argv)
    if args.cmd in ("history", "post") and not CHANNEL_ID.fullmatch(args.channel):
        sys.exit(f"refused: {args.channel!r} is not a channel id (an id looks like C0FOLLOWUP, it is not the channel's name)")

    if args.cmd == "history":
        body = call("conversations.history", {"channel": args.channel, "limit": args.limit})
        print(render_history(body["messages"]))
    elif args.cmd == "post":
        text = sys.stdin.read().rstrip("\n") if args.text == "-" else args.text
        params = {"channel": args.channel, "text": mention_ids(text)}
        if args.thread_ts:
            params["thread_ts"] = args.thread_ts
        body = call("chat.postMessage", params)
        print(f"posted to {body['channel']} at {body['ts']}")
    else:
        body = call("conversations.list", {"types": "public_channel"})
        for c in body["channels"]:
            print(f"{c['id']} #{c['name']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
