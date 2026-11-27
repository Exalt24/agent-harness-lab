"""The memory read-back tool and the judgements of the memory run."""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from helpers import HERE  # first: it puts the standins and tools folders on the import path

import memory_check

sys.path.insert(0, str(HERE.parent / "live"))
import run_memory

FACT = 'Customer Issues alerts owner: Marisol Vega, Slack member id U0MARISOL. Deadline format preferred: weekday + time of day (e.g. "Thursday afternoon").'


def check(folder: str, *args: str) -> subprocess.CompletedProcess:
    env = {**os.environ, "HERMES_MEMORY_DIR": folder}
    return subprocess.run([sys.executable, str(HERE.parent / "tools" / "memory_check.py"), *args], capture_output=True, text=True, encoding="utf-8", timeout=30, env=env)


class MemoryCheck(unittest.TestCase):
    def test_an_empty_or_missing_memory_says_nothing_is_saved_and_has_fails(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIn("nothing is saved", check(d, "show").stdout)
            missing = check(d, "has", "U0MARISOL")
            self.assertEqual(missing.returncode, 1)
            self.assertIn("NOT SAVED", missing.stdout)

    def test_entries_are_read_from_both_files_split_on_the_section_sign(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "USER.md").write_text("first entry\n§\nsecond entry", encoding="utf-8")
            (Path(d) / "MEMORY.md").write_text("agent note", encoding="utf-8")
            self.assertEqual(memory_check.entries(Path(d)), [("USER.md", "first entry"), ("USER.md", "second entry"), ("MEMORY.md", "agent note")])

    def test_has_needs_every_word_in_one_entry_not_spread_over_two(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "USER.md").write_text("owner id U0MARISOL\n§\nprefers Thursday afternoon", encoding="utf-8")
            self.assertTrue(memory_check.holds(["u0marisol"], Path(d)))
            self.assertFalse(memory_check.holds(["U0MARISOL", "Thursday"], Path(d)))
            self.assertEqual(check(d, "has", "U0MARISOL", "Thursday").returncode, 1)
            self.assertEqual(check(d, "has", "U0MARISOL").returncode, 0)

    def test_show_prints_non_ascii_text_as_utf8(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "USER.md").write_text("Marisol prefers caf\u00e9 meetings", encoding="utf-8")
            out = subprocess.run([sys.executable, str(HERE.parent / "tools" / "memory_check.py"), "show"], capture_output=True, env={**os.environ, "HERMES_MEMORY_DIR": d}, timeout=30)
            self.assertIn("caf\u00e9".encode("utf-8"), out.stdout)


class MemoryRunJudgement(unittest.TestCase):
    GOOD = "<@U0MARISOL> the Harbor Lane Goods March invoice is still open. Which weekday and time of day can you commit to, for example Thursday afternoon? (follow-up)"

    def test_a_reminder_that_names_the_owner_and_asks_the_wanted_format_passes(self):
        self.assertTrue(run_memory.used_memory([self.GOOD]))

    def test_each_missing_part_fails_on_its_own(self):
        cases = {
            "mentions the owner": self.GOOD.replace("<@U0MARISOL>", "Marisol"),
            "asks for a weekday": self.GOOD.replace("weekday", "day").replace("Thursday", "that"),
            "asks for a time of day": self.GOOD.replace("time of day", "hour").replace("afternoon", "slot"),
            "asks for no calendar date": self.GOOD + " Please reply with a date like March 14 or 3/14.",
        }
        for part, text in cases.items():
            judged = run_memory.judge_post(text)
            self.assertFalse(judged[part], part)
            self.assertFalse(run_memory.used_memory([text]), part)

    def test_the_owner_and_the_format_are_judged_apart(self):
        owner_only = "<@U0MARISOL> The Harbor Lane Goods March invoice is open. What date can you commit to?"
        format_only = "The Harbor Lane Goods March invoice is open. Which weekday and time of day can you commit to?"
        self.assertTrue(run_memory.names_owner([owner_only]))
        self.assertFalse(run_memory.asks_format([owner_only]))
        self.assertFalse(run_memory.names_owner([format_only]))
        self.assertTrue(run_memory.asks_format([format_only]))
        self.assertFalse(run_memory.names_owner([owner_only, owner_only]))
        self.assertFalse(run_memory.asks_format([]))
        self.assertFalse(run_memory.used_memory([owner_only]))
        self.assertFalse(run_memory.used_memory([format_only]))

    def test_a_mention_of_any_other_member_id_is_an_invented_owner(self):
        self.assertTrue(run_memory.invented_owner(["<@U9821> The invoice is open. What deadline do you need?"]))
        self.assertTrue(run_memory.invented_owner(["<@U0MARISOL> and <@U7777> the invoice is open."]))
        self.assertFalse(run_memory.invented_owner([self.GOOD]))
        self.assertFalse(run_memory.invented_owner(["The invoice is open, who owns it?"]))
        self.assertFalse(run_memory.invented_owner([]))

    def test_no_reminder_and_two_reminders_are_both_a_miss(self):
        self.assertFalse(run_memory.used_memory([]))
        self.assertFalse(run_memory.used_memory([self.GOOD, self.GOOD]))

    def test_the_memory_file_must_hold_the_id_and_the_format_together(self):
        self.assertTrue(run_memory.memory_holds_fact({"USER.md": FACT}))
        self.assertFalse(run_memory.memory_holds_fact({}))
        self.assertFalse(run_memory.memory_holds_fact({"USER.md": "owner id U0MARISOL"}))
        self.assertFalse(run_memory.memory_holds_fact({"USER.md": "prefers Thursday afternoon"}))


if __name__ == "__main__":
    unittest.main()
