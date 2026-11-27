"""Run the three hand-off agents end to end on made-up Slack messages and check what they did.

It seeds the client channel with made-up messages, runs the Customer Issues, Finance and Metrics and
Follow-up agents one after the other with `hermes -z` (one real agent turn each), then reads Slack and
the hand-off log and compares them with what the made-up data says must happen. Two modes, the same
seven checks.

Stand-in mode (default) needs the Slack stand-in on a port and a Hermes home that holds the three skills:

    HERMES_HOME=... SLACK_API_BASE=http://127.0.0.1:8790/api/ \
      python run_handoff.py --repo . --hermes "<command that runs hermes>" --base http://127.0.0.1:8790

Real mode (--real) runs against a real Slack workspace. Give the three channel ids and leave
SLACK_API_BASE unset; SLACK_BOT_TOKEN comes from the .env in HERMES_HOME. A real workspace cannot be
reset, so the script remembers the time it started and reads only what was posted after that. The app
posts the seven made-up messages itself, because the free workspace has one human member.

    HERMES_HOME=... python run_handoff.py --real --clients C0... --finance C0... --followup C0... \
      --repo . --hermes "<command that runs hermes>"

Exit code 0 means every check passed. The raw output is what the docs keep under docs/test-runs/.
"""
from __future__ import annotations

import argparse
import json
import os
import shlex
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

CLIENTS, FINANCE, FOLLOWUP = "C0CLIENTS", "C0FINANCE", "C0FOLLOWUP"

# (user, text). Every client, order and person is made up.
CLIENT_MESSAGES = [
    ("U0LEO", "Northwind Traders: order NW-1042 arrived with 2 cartons crushed, they want a replacement."),
    ("U0MAYA", "Replacement for NW-1042 shipped today, tracking sent to Northwind Traders."),
    ("U0LEO", "Harbor Lane Goods: still no invoice for the March shipment, this is the third time they ask."),
    ("U0FOUNDER", "Bluefin Retail asks whether the new sourcing quote can arrive before Friday."),
    ("U0MAYA", "Orchard Co.: the label on SKU OC-77 is printed in the wrong language."),
    ("U0LEO", "Fixed: OC-77 labels reprinted and approved by Orchard Co."),
    ("U0FOUNDER", "Thanks everyone, Orchard Co. is happy with the sample batch."),
]
OPEN_CLIENTS = ("Harbor Lane", "Bluefin")   # the two problems nobody resolved
BUDGET = "0.04"


def post(base: str, path: str, body: dict) -> dict:
    req = urllib.request.Request(base + path, data=json.dumps(body).encode(), method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode())


def state(base: str) -> dict:
    with urllib.request.urlopen(base + "/_test/state", timeout=30) as resp:
        return json.loads(resp.read().decode())


class StandIn:
    """The Slack stand-in: reset it, seed it, and read what the bot posted."""

    def __init__(self, base: str, clients: str, finance: str, followup: str) -> None:
        self.base, self.clients, self.finance, self.followup = base, clients, finance, followup

    def reset(self) -> None:
        post(self.base, "/_test/reset", {})

    def seed(self, user: str, text: str) -> None:
        post(self.base, "/_test/say", {"channel": self.clients, "user": user, "text": text, "deliver": False})

    def bot_posts(self, channel: str) -> list[str]:
        return [m["text"] for m in state(self.base)["messages"][channel] if m.get("bot_id")]


class Real:
    """A real Slack workspace: no reset, the app seeds the channel, and only what came after the start counts."""

    def __init__(self, clients: str, finance: str, followup: str) -> None:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
        import slack_cli

        self.slack = slack_cli
        self.clients, self.finance, self.followup = clients, finance, followup
        self.bot_user = slack_cli.call("auth.test", {})["user_id"]
        self.started = 0.0

    def reset(self) -> None:
        self.started = time.time()

    def seed(self, user: str, text: str) -> None:
        self.slack.call("chat.postMessage", {"channel": self.clients, "text": text})
        time.sleep(1.1)   # Slack orders messages by timestamp, one a second keeps the seed in order

    def bot_posts(self, channel: str) -> list[str]:
        messages = self.slack.call("conversations.history", {"channel": channel, "oldest": f"{self.started:.6f}", "limit": 100})["messages"]
        return [m["text"] for m in sorted(messages, key=lambda m: float(m["ts"])) if m.get("user") == self.bot_user and not m.get("subtype")]


def run_agent(hermes: list[str], skill: str, prompt: str, repo: str, log, model_args: list[str] | None = None) -> str:
    model_args = model_args or []
    started = time.monotonic()
    out = subprocess.run([*hermes, "-z", prompt, "--skills", skill, *model_args], cwd=repo, capture_output=True, text=True, encoding="utf-8", timeout=540)
    took = time.monotonic() - started
    log(f"--- agent {skill}: exit {out.returncode}, {took:.0f} s")
    log("prompt: " + prompt)
    log("answer:\n" + out.stdout.strip())
    if out.returncode != 0:
        log("stderr: " + out.stderr.strip()[-400:])
    return out.stdout


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=".")
    ap.add_argument("--hermes", required=True, help="the command that starts hermes, for example 'hermes'")
    ap.add_argument("--base", default="http://127.0.0.1:8790")
    ap.add_argument("--real", action="store_true", help="a real Slack workspace instead of the stand-in")
    ap.add_argument("--clients", default=CLIENTS, help="channel id of the client channel")
    ap.add_argument("--finance", default=FINANCE, help="channel id of the finance channel")
    ap.add_argument("--followup", default=FOLLOWUP, help="channel id of the follow-up channel")
    ap.add_argument("--model", help="a model name for every agent turn, passed as hermes -m (default: the one in the Hermes config)")
    args = ap.parse_args()
    model_args = ["-m", args.model] if args.model else []
    hermes = shlex.split(args.hermes, posix=os.name != "nt")
    lines: list[str] = []
    if args.real and os.environ.get("SLACK_API_BASE"):
        sys.exit("real mode: unset SLACK_API_BASE, it would point the tools at a stand-in")
    slack = Real(args.clients, args.finance, args.followup) if args.real else StandIn(args.base, args.clients, args.finance, args.followup)

    def log(text: str) -> None:
        print(text, flush=True)
        lines.append(text)

    # the same folder the alerts tool uses: HERMES_ALERTS_DIR, else alerts/ in HERMES_HOME
    alerts_dir = os.environ.get("HERMES_ALERTS_DIR") or os.path.join(os.environ.get("HERMES_HOME", ""), "alerts")
    if not os.environ.get("HERMES_ALERTS_DIR") and not os.environ.get("HERMES_HOME"):
        sys.exit("set HERMES_HOME or HERMES_ALERTS_DIR")

    # a fresh start: empty channels (the stand-in) or a start time (a real workspace), and the hand-off inbox files of an earlier run removed
    slack.reset()
    for name in os.listdir(alerts_dir) if os.path.isdir(alerts_dir) else []:
        if name.endswith((".jsonl", ".cursor")) or name == "hand-offs.log":
            os.remove(os.path.join(alerts_dir, name))

    log("=== seed: made-up messages in #client-issues" + (" (posted by the app in a real workspace)" if args.real else ""))
    for user, text in CLIENT_MESSAGES:
        slack.seed(user, text)
        log(f"{user}: {text}")

    log("\n=== agent 1: Customer Issues reads the client channel")
    run_agent(hermes, "customer-issues", f"Run the Customer Issues check on channel {args.clients}.", args.repo, log, model_args)
    log("\n=== agent 2: Finance and Metrics posts the cost summary")
    run_agent(hermes, "finance-metrics", f"Run the Finance and Metrics report for 2026-11 with a budget of {BUDGET} dollars a line. The finance channel is {args.finance}.", args.repo, log, model_args)
    log("\n=== agent 3: Follow-up works through its inbox")
    run_agent(hermes, "follow-up", f"Process the follow-up inbox. The follow-up channel is {args.followup}.", args.repo, log, model_args)

    log("\n=== Slack #finance")
    finance = slack.bot_posts(args.finance)
    log("\n---\n".join(finance))
    log("\n=== Slack #follow-up")
    reminders = slack.bot_posts(args.followup)
    for r in reminders:
        log("- " + r)
    log("\n=== hand-off log (who told whom)")
    with open(os.path.join(alerts_dir, "hand-offs.log"), encoding="utf-8") as fh:
        record = [json.loads(x) for x in fh if x.strip()]
    for r in record:
        log(json.dumps(r, ensure_ascii=False))

    sent = [r for r in record if r["event"] == "sent"]
    read = [r for r in record if r["event"] == "read"]
    checks = {
        "customer-issues alerted for each open client and for no other": sorted(
            c for c in OPEN_CLIENTS if any(r["from"] == "customer-issues" and c in r["subject"] + r["text"] for r in sent)
        ) == sorted(OPEN_CLIENTS) and sum(r["from"] == "customer-issues" for r in sent) == len(OPEN_CLIENTS),
        "no alert for a resolved problem": not any(w in r["subject"] + r["text"] for r in sent for w in ("Northwind", "Orchard")),
        "finance-metrics alerted for the two over-budget lines": sum(r["from"] == "finance-metrics" for r in sent) == 2,
        "the cost summary reached #finance": any("Total: $" in t for t in finance),
        "follow-up read every alert once": sorted(r["id"] for r in read) == sorted(r["id"] for r in sent),
        "follow-up posted one reminder per alert": len(reminders) == len(sent),
        "customer alerts went to Maya, finance alerts to Leo": any("<@U0MAYA>" in t for t in reminders) and any("<@U0LEO>" in t for t in reminders),
    }
    log("\n=== checks")
    for name, ok in checks.items():
        log(f"{'PASS' if ok else 'FAIL'}  {name}")
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
