"""Write rows to a Google Sheet and read them back, through a Sheets command line tool.

The Hermes skills call this one file, and it calls the Sheets tool named by GSHEETS_CMD, a command
that takes `create <title>`, `append <id> <range> --values a,b,c` and `read <id> <range>` (the
`gsheets.py` of a personal Google suite has exactly those). The tool is told one row at a time and
splits columns on commas, so a comma inside a cell is turned into a semicolon here before the call.

    GSHEETS_CMD="python /path/to/gsheets.py" python sheets_cli.py add-row <sheet id> "Ideas!A1:E1" cell1 cell2 ...
    GSHEETS_CMD=... python sheets_cli.py read <sheet id> "Ideas!A1:E20"
"""
from __future__ import annotations

import argparse
import os
import shlex
import subprocess
import sys
from pathlib import Path


def clean_cell(value: str) -> str:
    """One line, no commas: the Sheets tool splits columns on commas and rows on calls."""
    return " ".join(value.replace(",", ";").split())


def env_value(name: str) -> str:
    """The variable from the environment, else from the .env in HERMES_HOME (a terminal tool may not pass the environment on)."""
    value = os.environ.get(name, "")
    home = os.environ.get("HERMES_HOME")
    if not value and home and (Path(home) / ".env").is_file():
        for line in (Path(home) / ".env").read_text(encoding="utf-8").splitlines():
            if line.startswith(name + "="):
                value = line.split("=", 1)[1].strip()
    return value


def tool() -> list[str]:
    raw = env_value("GSHEETS_CMD")
    if not raw:
        sys.exit("GSHEETS_CMD is not set")
    parts = shlex.split(raw, posix=os.name != "nt")
    # non-POSIX splitting (Windows paths keep their backslashes) leaves the quotes on a token: take them off
    return [p[1:-1] if len(p) > 1 and p[0] == p[-1] and p[0] in "\"'" else p for p in parts]


def run(args: list[str]) -> str:
    out = subprocess.run([*tool(), *args], capture_output=True, text=True, encoding="utf-8", timeout=120)
    if out.returncode != 0:
        sys.exit(f"sheets tool failed ({out.returncode}): {out.stderr.strip()[-300:]}")
    return out.stdout


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("add-row")
    a.add_argument("sheet")
    a.add_argument("range")
    a.add_argument("cells", nargs="+")
    r = sub.add_parser("read")
    r.add_argument("sheet")
    r.add_argument("range")
    args = ap.parse_args(argv)

    if args.cmd == "add-row":
        values = ",".join(clean_cell(c) for c in args.cells)
        print(run(["append", args.sheet, args.range, "--values", values]).strip() or "row added")
    else:
        print(run(["read", args.sheet, args.range]).rstrip())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
