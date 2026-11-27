"""The hand-off inbox between Hermes agents: one JSON line per alert, one file per receiving agent.

An agent that finds something the Follow-up agent should chase sends an alert. The Follow-up agent
reads its inbox, which marks what it read, so each alert is handled once. Every send and read is
also appended to hand-offs.log, which is the record of who told whom what.

    python alerts.py send --from customer-issues --to follow-up --subject "..." --text "..."
    python alerts.py send ... --text - <<'EOF'        # text from stdin, so the shell leaves dollar signs alone
    python alerts.py read --agent follow-up        # unread alerts, marks them read
    python alerts.py log                           # the whole hand-off record

The folder is HERMES_ALERTS_DIR, or alerts/ inside HERMES_HOME.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

AGENTS = ("customer-issues", "finance-metrics", "follow-up")
MIN_TEXT = 20   # an alert has to say what is open; shorter is a text the shell cut off


def alerts_dir() -> Path:
    base = os.environ.get("HERMES_ALERTS_DIR")
    if not base:
        home = os.environ.get("HERMES_HOME")
        if not home:
            sys.exit("set HERMES_ALERTS_DIR or HERMES_HOME")
        base = str(Path(home) / "alerts")
    path = Path(base)
    path.mkdir(parents=True, exist_ok=True)
    return path


# Who answers for what an agent finds: a Slack member id per sending agent. A deployment puts its own
# in owners.json next to the inbox files ({"customer-issues": "U01ABC2DEF3", ...}); these are the made-up ones of the demo.
DEFAULT_OWNERS = {"customer-issues": "U0MAYA", "finance-metrics": "U0LEO"}


def owner_mention(sender: str, folder: Path) -> str:
    path = folder / "owners.json"
    owners = json.loads(path.read_text(encoding="utf-8")) if path.exists() else DEFAULT_OWNERS
    return f"<@{owners[sender]}>" if sender in owners else "(no owner set)"


def log_line(folder: Path, record: dict) -> None:
    with (folder / "hand-offs.log").open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")


def send(sender: str, to: str, subject: str, text: str, folder: Path | None = None) -> dict:
    folder = folder or alerts_dir()
    if sender not in AGENTS or to not in AGENTS:
        raise SystemExit(f"agents are {', '.join(AGENTS)}")
    if sender == to:
        raise SystemExit("an agent does not alert itself")
    if len(text.strip()) < MIN_TEXT:
        raise SystemExit(f"refused: the alert text is {len(text.strip())} characters, it must say what is open in at least {MIN_TEXT} "
                         "(a text cut short by the shell is the usual cause: send it on stdin from a quoted heredoc)")
    inbox = folder / f"{to}.jsonl"
    rows = [json.loads(line) for line in inbox.read_text(encoding="utf-8").splitlines() if line.strip()] if inbox.exists() else []
    cursor = folder / f"{to}.cursor"
    unread = rows[int(cursor.read_text(encoding="utf-8")) if cursor.exists() else 0:]
    for row in unread:
        if row["from"] == sender and row["subject"] == subject:
            raise SystemExit(f"refused: {row['id']} from {sender} with the subject {subject!r} is already waiting unread")
    n = len(rows) + 1
    record = {"id": f"{to}-{n:03d}", "ts": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "from": sender, "to": to,
              "subject": subject, "text": text}
    with inbox.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")
    log_line(folder, {"event": "sent", **record})
    return record


def read(agent: str, folder: Path | None = None) -> list[dict]:
    folder = folder or alerts_dir()
    inbox = folder / f"{agent}.jsonl"
    cursor = folder / f"{agent}.cursor"
    seen = int(cursor.read_text(encoding="utf-8")) if cursor.exists() else 0
    rows = [json.loads(line) for line in inbox.read_text(encoding="utf-8").splitlines() if line.strip()] if inbox.exists() else []
    fresh = rows[seen:]
    cursor.write_text(str(len(rows)), encoding="utf-8")
    for row in fresh:
        log_line(folder, {"event": "read", "id": row["id"], "by": agent, "ts": time.strftime("%Y-%m-%dT%H:%M:%S%z")})
    return fresh


# An empty inbox is where a small model stopped when the task was a direct ask to an owner, not an inbox job
# (the skill's section on it sat after the steps and was never reached). The pointer rides in the tool's own output, at the moment of the decision.
EMPTY_INBOX = (
    "no new alerts\n"
    "If the task asked you to ask an owner for a deadline and named no alert, that is a direct ask and the empty inbox does not matter: "
    "follow 'Asking an owner directly' in the follow-up skill."
)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("send")
    s.add_argument("--from", dest="sender", required=True)
    s.add_argument("--to", required=True)
    s.add_argument("--subject", required=True)
    s.add_argument("--text", required=True)
    r = sub.add_parser("read")
    r.add_argument("--agent", required=True)
    sub.add_parser("log")
    args = ap.parse_args(argv)

    if args.cmd == "send":
        text = sys.stdin.read().rstrip("\n") if args.text == "-" else args.text
        rec = send(args.sender, args.to, args.subject, text)
        print(f"alert {rec['id']} sent from {rec['from']} to {rec['to']}")
    elif args.cmd == "read":
        rows = read(args.agent)
        if not rows:
            print(EMPTY_INBOX)
        for row in rows:
            print(f"{row['id']} from {row['from']}, owner {owner_mention(row['from'], alerts_dir())}: {row['subject']}: {row['text']}")
    else:
        log = alerts_dir() / "hand-offs.log"
        print(log.read_text(encoding="utf-8") if log.exists() else "")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
