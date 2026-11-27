"""Print the short Slack version of the monthly cost report, worked out by code, not by a model.

It runs the repository's report command, reads the Markdown table it prints and writes the month,
the total, the three most expensive agent and task lines and the cached share of prompt tokens.
Every figure is copied from the table. A scheduled Hermes job can deliver this output as it is
(`hermes cron create ... --no-agent --script cost_summary.py`), or inject it into an agent's prompt.

    python cost_summary.py --month 2026-11 [--repo .] [--ledger bench/results] [--over 0.04]
"""
from __future__ import annotations

import argparse
import datetime
import os
import subprocess
import sys
from pathlib import Path


def parse_table(markdown: str) -> tuple[list[dict], dict]:
    rows: list[dict] = []
    total: dict = {}
    for line in markdown.splitlines():
        if not line.startswith("|") or line.startswith("|---") or line.startswith("| Agent"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) != 7:
            continue
        row = {"agent": cells[0], "task": cells[1], "calls": int(cells[2].replace(",", "")),
               "prompt": int(cells[3].replace(",", "")), "cached": int(cells[4].replace(",", "")),
               "output": int(cells[5].replace(",", "")), "cost": cells[6], "cost_value": float(cells[6].lstrip("$"))}
        if cells[0] == "TOTAL":
            total = row
        else:
            rows.append(row)
    if not total:
        raise ValueError("the report has no TOTAL row")
    return rows, total


def summary(month: str, markdown: str, over: float | None = None) -> str:
    rows, total = parse_table(markdown)
    top = sorted(rows, key=lambda r: r["cost_value"], reverse=True)[:3]
    share = 100.0 * total["cached"] / total["prompt"] if total["prompt"] else 0.0
    lines = [f"AI cost report {month} (list price, not an invoice)",
             f"Total: {total['cost']} across {total['calls']:,} calls",
             "Most expensive lines:"]
    lines += [f"{i}. {r['agent']} | {r['task']} | {r['cost']} | {r['calls']} calls" for i, r in enumerate(top, 1)]
    lines.append(f"Prompt tokens served from cache: {share:.2f}%")
    if over is not None:
        # written as "N dollars", not "$N": a dollar sign typed inside double quotes in a shell is lost
        lines += [f"OVER BUDGET ({over:g} dollars a line): {r['agent']} | {r['task']} | {r['cost_value']:g} dollars"
                  for r in sorted(rows, key=lambda r: r["cost_value"], reverse=True) if r["cost_value"] > over]
    unpriced = [ln for ln in markdown.splitlines() if ln.startswith("UNPRICED")]
    lines += unpriced
    return "\n".join(lines)


def without_over_lines(text: str) -> str:
    """The part of the summary that goes to the channel: the over-budget lines are for the Follow-up agent."""
    return "\n".join(line for line in text.splitlines() if not line.startswith("OVER BUDGET"))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", default=datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m"), help="YYYY-MM, default the current month in UTC")
    ap.add_argument("--repo", default=os.environ.get("AGENT_HARNESS_LAB_DIR", "."), help="the repository folder, default AGENT_HARNESS_LAB_DIR or the current folder")
    ap.add_argument("--ledger", default="bench/results")
    ap.add_argument("--over", type=float, help="also list every line costing more than this many dollars")
    ap.add_argument("--post", metavar="CHANNEL_ID", help="also post the summary, without the OVER BUDGET lines, to this Slack channel (needs chat:write)")
    args = ap.parse_args()
    out = subprocess.run(["node", "src/cost/cli.ts", "report", "--ledger", args.ledger, "--month", args.month,
                          "--task-depth", "2", "--format", "md", "--strict"],
                         cwd=Path(args.repo), capture_output=True, text=True, encoding="utf-8", timeout=120)
    if out.returncode not in (0, 2):
        print(f"cost report failed (exit {out.returncode}): {out.stderr.strip()[:200]}", file=sys.stderr)
        return 1
    text = summary(args.month, out.stdout, args.over)
    print(text)
    if args.post:
        import slack_cli   # the sibling tool: same token and address handling

        body = without_over_lines(text)
        print(f"posted to {slack_cli.call('chat.postMessage', {'channel': args.post, 'text': body})['channel']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
