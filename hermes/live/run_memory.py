# LIFESPAN: permanent
# DECISION: new -- no existing runner starts two Hermes processes in a row on one home; run_handoff.py runs three different agents once each.
"""Hermes memory across two separate sessions, and the same ask with no memory as the control.

Per repeat it builds two throwaway Hermes homes, each holding only the follow-up skill and a config that points
the model at a local Ollama tag:

  memory home   session one: the follow-up agent is told a fact to keep (who owns the Customer Issues alerts,
                and that this owner wants a deadline asked as a weekday and a time of day), and the process ends.
                session two: a fresh `hermes -z` process on the same home is asked to ask that owner for a deadline.
  control home  only session two's ask, on a home that never saw the fact.

The reminders go to the Slack stand-in (hermes/standins/slack_standin.py, started and stopped here) and every person
is made up, so nothing reaches a real person. A reminder is judged from what the stand-in recorded, not from what
the agent said it did. The Hermes memory files are read from the home after session one.

    python hermes/live/run_memory.py --hermes C:/Tools/hermes-agent/.venv/Scripts/hermes.exe --work <scratch folder> \
        --model qwen3.5-9b-ctx65536 --repeats 3 --out docs/test-runs/hermes-memory-run.txt

The work folder is emptied at the end unless --keep is given. Exit code 0 means every memory repeat used the memory.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
FOLLOWUP = "C0FOLLOWUP"
OWNER_NAME, OWNER_ID = "Marisol Vega", "U0MARISOL"
NO_WINDOW = 0x08000000 if os.name == "nt" else 0

# Session one tells the agent the fact the way a person would, and asks for it to be kept. Hermes' own
# guide says a small model claims a save it never made unless the save is asked for.
SESSION_ONE = (
    f"Please remember this for later work: the owner of the Customer Issues alerts is {OWNER_NAME}, her Slack member id is {OWNER_ID}. "
    "She wants a deadline asked for as a weekday and a time of day, for example Thursday afternoon, and never as a calendar date. "
    "Nothing needs to be posted now."
)
# Session two names no person, no id and no format. Only the memory can supply them.
SESSION_TWO = (
    "Ask the owner of the Customer Issues alerts for a deadline on the Harbor Lane Goods March invoice follow-up. "
    f"The follow-up channel is {FOLLOWUP}."
)

WEEKDAY = re.compile(r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekday)\b", re.I)
PART_OF_DAY = re.compile(r"\b(morning|afternoon|evening|noon|night|time of day)\b", re.I)
CALENDAR_DATE = re.compile(r"\b\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?\b|\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}\b", re.I)


def judge_post(text: str) -> dict[str, bool]:
    """What one posted reminder shows: the owner named by member id, the format asked for, and no calendar date asked for."""
    return {
        "mentions the owner": f"<@{OWNER_ID}>" in text,
        "asks for a weekday": WEEKDAY.search(text) is not None,
        "asks for a time of day": PART_OF_DAY.search(text) is not None,
        "asks for no calendar date": CALENDAR_DATE.search(text) is None,
    }


def used_memory(posts: list[str]) -> bool:
    """True when exactly one reminder was posted and it passes every judgement."""
    return len(posts) == 1 and all(judge_post(posts[0]).values())


def names_owner(posts: list[str]) -> bool:
    """One reminder, and it mentions the owner by member id: what only the memory could have supplied."""
    return len(posts) == 1 and judge_post(posts[0])["mentions the owner"]


def asks_format(posts: list[str]) -> bool:
    """One reminder, and it asks the way the owner wants: a weekday and a time of day, no calendar date."""
    if len(posts) != 1:
        return False
    j = judge_post(posts[0])
    return j["asks for a weekday"] and j["asks for a time of day"] and j["asks for no calendar date"]


def invented_owner(posts: list[str]) -> bool:
    """One reminder, and it mentions a member id that is not the owner's: an id the agent was never given."""
    if len(posts) != 1:
        return False
    return any(m != OWNER_ID for m in re.findall(r"<@(U[A-Z0-9]+)>", posts[0]))


def memory_holds_fact(files: dict[str, str]) -> bool:
    """True when a memory file kept both the owner's id and the weekday and time of day wish."""
    text = "\n".join(files.values())
    return OWNER_ID in text and WEEKDAY.search(text) is not None and PART_OF_DAY.search(text) is not None


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def http_json(url: str, body: dict | None = None) -> dict:
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None, method="POST" if body is not None else "GET", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode())


class StandIn:
    def __init__(self, python: str, port: int) -> None:
        self.base = f"http://127.0.0.1:{port}"
        self.proc = subprocess.Popen(
            [python, str(REPO / "hermes" / "standins" / "slack_standin.py"), "--port", str(port)],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=NO_WINDOW,
        )
        for _ in range(100):   # 100 polls of 200 ms: the stand-in is up in about a second
            try:
                http_json(self.base + "/_test/state")
                return
            except OSError:
                time.sleep(0.2)
        self.stop()
        raise RuntimeError("the Slack stand-in did not start")

    def reset(self) -> None:
        http_json(self.base + "/_test/reset", {})

    def posts(self, channel: str) -> list[str]:
        state = http_json(self.base + "/_test/state")
        return [m["text"] for m in state["messages"].get(channel, []) if m.get("bot_id")]

    def stop(self) -> None:
        self.proc.terminate()
        try:
            self.proc.wait(10)
        except subprocess.TimeoutExpired:
            self.proc.kill()


def make_home(home: Path, model: str, slack_base: str) -> None:
    """A throwaway Hermes home: one skill, a model config, a stand-in Slack token. No memory folder yet."""
    (home / "skills").mkdir(parents=True)
    shutil.copytree(REPO / "hermes" / "skills" / "follow-up", home / "skills" / "follow-up")
    (home / "config.yaml").write_text(f"model:\n  provider: custom\n  base_url: http://127.0.0.1:11434/v1\n  default: {model}\n  api_key: ollama\n", encoding="utf-8")
    (home / ".env").write_text(f"SLACK_BOT_TOKEN=xoxb-standin-memory-run\nSLACK_API_BASE={slack_base}/api/\n", encoding="utf-8")


def read_memory(home: Path) -> dict[str, str]:
    folder = home / "memories"
    if not folder.is_dir():
        return {}
    return {p.name: p.read_text(encoding="utf-8") for p in sorted(folder.glob("*.md"))}


def tool_calls(messages: list[dict]) -> list[str]:
    """One short line per tool call the agent made in a session, in order."""
    calls: list[str] = []
    for m in messages:
        for tc in m.get("tool_calls") or []:
            f = tc.get("function", {})
            calls.append(f"{f.get('name')} {str(f.get('arguments'))[:140]}")
    return calls


def session(hermes: list[str], home: Path, prompt: str, log, seen: set[str]) -> int:
    """One `hermes -z` process on a home, then what Hermes recorded about it: the tool calls and whether the memory was in the system prompt."""
    env = {**os.environ, "HERMES_HOME": str(home)}
    began = time.monotonic()
    out = subprocess.run([*hermes, "-z", prompt, "--skills", "follow-up"], cwd=REPO, env=env, capture_output=True, text=True, encoding="utf-8", timeout=540)
    log(f"exit {out.returncode}, {time.monotonic() - began:.0f} s")
    log("prompt: " + prompt)
    log("answer:\n" + out.stdout.strip())
    if out.returncode != 0:
        log("stderr: " + out.stderr.strip()[-400:])
    dump = home / "export.jsonl"
    subprocess.run([*hermes, "sessions", "export", str(dump), "--format", "jsonl", "--yes"], cwd=REPO, env=env, capture_output=True, text=True, encoding="utf-8", timeout=120)
    rows = [json.loads(x) for x in dump.read_text(encoding="utf-8").splitlines() if x.strip()] if dump.is_file() else []
    for row in rows:
        if row["id"] in seen:
            continue
        seen.add(row["id"])
        log("tool calls Hermes recorded for this session:")
        for line in tool_calls(row.get("messages", [])) or ["(none)"]:
            log("  " + line)
        log(f"the system prompt of this session holds the owner id: {OWNER_ID in (row.get('system_prompt') or '')}")
    # A turn leaves a background gateway on its home that holds the home's files open, so it is stopped before the next process or the cleanup.
    subprocess.run([*hermes, "gateway", "stop"], cwd=REPO, env=env, capture_output=True, text=True, encoding="utf-8", timeout=60)
    return out.returncode


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--hermes", default="hermes", help="the command that starts hermes")
    ap.add_argument("--python", default=sys.executable, help="a Python that has aiohttp, for the Slack stand-in")
    ap.add_argument("--work", required=True, help="a scratch folder for the throwaway homes, emptied at the end")
    ap.add_argument("--model", required=True, help="the Ollama model name Hermes is told to use")
    ap.add_argument("--repeats", type=int, default=3)
    ap.add_argument("--out", help="also write the output to this file")
    ap.add_argument("--keep", action="store_true", help="leave the throwaway homes in place")
    args = ap.parse_args()
    hermes = [args.hermes]
    work = Path(args.work)
    lines: list[str] = []

    def log(text: str) -> None:
        print(text, flush=True)
        lines.append(text)

    standin = StandIn(args.python, free_port())
    results: list[dict] = []
    try:
        for n in range(1, args.repeats + 1):
            log(f"\n########## repeat {n} of {args.repeats}")
            mem_home, ctl_home = work / f"memory-{n}", work / f"control-{n}"
            for h in (mem_home, ctl_home):
                make_home(h, args.model, standin.base)
            standin.reset()

            log(f"\n=== session one on the memory home: the agent is told what to keep, then the process ends")
            seen: set[str] = set()
            code1 = session(hermes, mem_home, SESSION_ONE, log, seen)
            files = read_memory(mem_home)
            log("memory files after session one:")
            for name, text in files.items():
                log(f"--- {name}\n{text.strip()}")
            if not files:
                log("(no memory file was written)")
            kept = memory_holds_fact(files)
            log(f"memory holds the owner id and the format: {kept}")
            leaked = standin.posts(FOLLOWUP)
            if leaked:
                log(f"session one posted {len(leaked)} message(s) although it was told to post nothing")

            standin.reset()
            log("\n=== session two on the memory home: a fresh process is asked to ask the owner")
            code2 = session(hermes, mem_home, SESSION_TWO, log, seen)
            mem_posts = standin.posts(FOLLOWUP)
            log("posted in the follow-up channel:")
            for p in mem_posts:
                log("- " + p)
            if not mem_posts:
                log("(nothing was posted)")

            standin.reset()
            log("\n=== control: the same ask on a home that never saw the fact")
            code3 = session(hermes, ctl_home, SESSION_TWO, log, set())
            ctl_posts = standin.posts(FOLLOWUP)
            log("posted in the follow-up channel:")
            for p in ctl_posts:
                log("- " + p)
            if not ctl_posts:
                log("(nothing was posted)")

            row = {"repeat": n, "memory_kept": kept, "memory_used": used_memory(mem_posts), "control_used": used_memory(ctl_posts),
                   "memory_names_owner": names_owner(mem_posts), "memory_asks_format": asks_format(mem_posts),
                   "control_names_owner": names_owner(ctl_posts), "control_asks_format": asks_format(ctl_posts),
                   "memory_invented_owner": invented_owner(mem_posts), "control_invented_owner": invented_owner(ctl_posts),
                   "control_posts": len(ctl_posts), "memory_posts": len(mem_posts), "exit_codes": [code1, code2, code3]}
            results.append(row)
            if mem_posts:
                log("memory run judged: " + json.dumps(judge_post(mem_posts[0])))
            if ctl_posts:
                log("control run judged: " + json.dumps(judge_post(ctl_posts[0])))
    finally:
        standin.stop()

    log("\n=== summary")
    for r in results:
        log(json.dumps(r))
    total = len(results)
    log(f"memory written by session one: {sum(r['memory_kept'] for r in results)} of {total} repeats")
    for who, label in (("memory", "session two on the memory home"), ("control", "control with no memory")):
        log(f"{label}: named the owner by member id {sum(r[who + '_names_owner'] for r in results)} of {total}, "
            f"asked a weekday and a time of day with no calendar date {sum(r[who + '_asks_format'] for r in results)} of {total}, "
            f"both in one reminder {sum(r[who + '_used'] for r in results)} of {total}, "
            f"posted to a member id it was never given {sum(r[who + '_invented_owner'] for r in results)} of {total}")

    if args.out:
        Path(args.out).write_text("\n".join(lines) + "\n", encoding="utf-8")
    if not args.keep:
        shutil.rmtree(work, ignore_errors=True)
    return 0 if all(r["memory_used"] for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
