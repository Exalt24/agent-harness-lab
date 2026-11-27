"""Create and read ClickUp tasks through the ClickUp REST API v2, for a Hermes skill.

Standard library only. The address is https://api.clickup.com/api/v2 unless CLICKUP_API_BASE is
set (the tests and the demo point it at a local stand-in). The personal token, which starts with
`pk_`, comes from CLICKUP_API_TOKEN or the .env in HERMES_HOME, and goes in the Authorization
header as it is, without a Bearer prefix, as the ClickUp documentation says.

    python clickup_cli.py create-task <list id> --name "..." [--description "..."] [--priority 1-4]
    python clickup_cli.py get-task <task id>
    python clickup_cli.py list-tasks <list id>
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path


def env_value(name: str) -> str:
    value = os.environ.get(name, "")
    if value:
        return value
    home = os.environ.get("HERMES_HOME")
    if home and (Path(home) / ".env").is_file():
        for line in (Path(home) / ".env").read_text(encoding="utf-8").splitlines():
            if line.startswith(name + "="):
                return line.split("=", 1)[1].strip()
    return ""


def request(method: str, path: str, body: dict | None = None) -> dict:
    token = env_value("CLICKUP_API_TOKEN")
    if not token:
        sys.exit("CLICKUP_API_TOKEN is not set")
    base = (env_value("CLICKUP_API_BASE") or "https://api.clickup.com/api/v2").rstrip("/")
    req = urllib.request.Request(
        base + path,
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={"Authorization": token, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:200]
        raise SystemExit(f"clickup {method} {path}: HTTP {e.code} {detail}") from e


def task_line(task: dict) -> str:
    status = (task.get("status") or {}).get("status", "?")
    return f"{task['id']} [{status}] {task['name']}"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create-task")
    c.add_argument("list_id")
    c.add_argument("--name", required=True)
    c.add_argument("--description", default="")
    c.add_argument("--priority", type=int, choices=[1, 2, 3, 4])
    g = sub.add_parser("get-task")
    g.add_argument("task_id")
    ls = sub.add_parser("list-tasks")
    ls.add_argument("list_id")
    args = ap.parse_args(argv)

    if args.cmd == "create-task":
        body: dict = {"name": args.name, "description": args.description}
        if args.priority:
            body["priority"] = args.priority
        print("created " + task_line(request("POST", f"/list/{args.list_id}/task", body)))
    elif args.cmd == "get-task":
        task = request("GET", f"/task/{args.task_id}")
        print(task_line(task))
        if task.get("description"):
            print("description: " + task["description"])
    else:
        for task in request("GET", f"/list/{args.list_id}/task").get("tasks", []):
            print(task_line(task))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
