# LIFESPAN: permanent
# DECISION: new -- Hermes has a write-only memory tool and no read command a skill can call, and a 9B model said "saved" in one run of two without calling it.
"""Read back what Hermes' own memory holds, so "saved" is claimed only after the file shows it.

Hermes keeps its memory as two Markdown files in the Hermes home: memories/USER.md (the user's profile) and
memories/MEMORY.md (the agent's notes). Its `memory` tool writes them and has no read action. A small model
sometimes answers "saved" without calling the tool, and then the next session knows nothing.

    python memory_check.py show                 # every entry in both files, or a line saying the memory is empty
    python memory_check.py has <word> [<word>]  # exit 0 and "kept" when one entry holds every word, else exit 1 and "NOT SAVED"

The folder is HERMES_HOME/memories, or HERMES_MEMORY_DIR when set. Entries are separated by a line holding only the section sign.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

SEPARATOR = "§"
FILES = ("USER.md", "MEMORY.md")


def memory_dir() -> Path:
    base = os.environ.get("HERMES_MEMORY_DIR")
    if not base:
        home = os.environ.get("HERMES_HOME")
        if not home:
            sys.exit("set HERMES_MEMORY_DIR or HERMES_HOME")
        base = str(Path(home) / "memories")
    return Path(base)


def entries(folder: Path | None = None) -> list[tuple[str, str]]:
    """(file name, entry text) for every non-empty entry of both memory files."""
    folder = folder or memory_dir()
    out: list[tuple[str, str]] = []
    for name in FILES:
        path = folder / name
        if not path.is_file():
            continue
        for part in path.read_text(encoding="utf-8").split(SEPARATOR):
            if part.strip():
                out.append((name, part.strip()))
    return out


def holds(words: list[str], folder: Path | None = None) -> bool:
    """True when ONE entry contains every word, case aside: two half entries do not make a kept fact."""
    return any(all(w.lower() in text.lower() for w in words) for _, text in entries(folder))


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")   # a pipe on Windows defaults to the legacy code page
    args = list(sys.argv[1:] if argv is None else argv)
    if not args or args[0] not in ("show", "has") or (args[0] == "has" and len(args) < 2):
        sys.exit(__doc__)
    if args[0] == "show":
        found = entries()
        if not found:
            print("memory is empty: nothing is saved")
        for name, text in found:
            print(f"[{name}] {text}")
        return 0
    if holds(args[1:]):
        print("kept: one entry holds " + ", ".join(args[1:]))
        return 0
    print("NOT SAVED: no memory entry holds " + ", ".join(args[1:]) + ". Call the memory tool again, then run this check again.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
