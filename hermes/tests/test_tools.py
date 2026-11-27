"""The hand-off inbox, the Sheets wrapper, the cost summary and the ClickUp CLI."""
import contextlib
import io
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from helpers import HERE, Served  # first: it puts the standins and tools folders on the import path

import alerts
import clickup_cli
import clickup_standin
import cost_summary
import sheets_cli

REPORT = """# Cost report 2026-11

Prices as published, retrieved 2026-11-27. Dollars are token counts times list price, not an invoice.

| Agent | Task | Calls | Prompt tokens | Cached | Output tokens | Cost |
|---|---|---:|---:|---:|---:|---:|
| a-bench | cheap/one | 7 | 1,000 | 0 | 10 | $0.0100 |
| b-bench | dear/two | 3 | 2,000 | 1,000 | 20 | $0.1200 |
| c-bench | mid/three | 5 | 1,000 | 500 | 10 | $0.0450 |
| c-bench | tiny/four | 5 | 1,000 | 0 | 10 | $0.000900 |
| TOTAL |  | 20 | 5,000 | 1,500 | 50 | $0.1759 |
"""


class Alerts(unittest.TestCase):
    def test_an_alert_is_read_once_and_every_step_is_logged(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            a = alerts.send("customer-issues", "follow-up", "Harbor Lane", "no invoice for the March shipment", folder)
            b = alerts.send("finance-metrics", "follow-up", "caching naive", "over $0.04 for the month", folder)
            self.assertEqual((a["id"], b["id"]), ("follow-up-001", "follow-up-002"))
            self.assertEqual([r["id"] for r in alerts.read("follow-up", folder)], ["follow-up-001", "follow-up-002"])
            self.assertEqual(alerts.read("follow-up", folder), [])
            alerts.send("customer-issues", "follow-up", "Bluefin", "quote wanted before Friday", folder)
            self.assertEqual([r["subject"] for r in alerts.read("follow-up", folder)], ["Bluefin"])
            events = [line.split('"event": "')[1].split('"')[0] for line in (folder / "hand-offs.log").read_text(encoding="utf-8").splitlines()]
            self.assertEqual(events, ["sent", "sent", "read", "read", "sent", "read"])

    def test_a_text_the_shell_cut_short_and_a_repeat_of_an_unread_alert_are_refused(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            with self.assertRaises(SystemExit) as e:
                alerts.send("finance-metrics", "follow-up", "caching naive", "2026-11", folder)
            self.assertIn("quoted heredoc", str(e.exception))
            alerts.send("finance-metrics", "follow-up", "caching naive", "2026-11 over the 0.04 dollar budget", folder)
            with self.assertRaises(SystemExit) as e:
                alerts.send("finance-metrics", "follow-up", "caching naive", "2026-11 over the 0.04 dollar budget again", folder)
            self.assertIn("already waiting unread", str(e.exception))
            alerts.send("customer-issues", "follow-up", "caching naive", "same subject from another agent is fine here", folder)   # a different sender
            alerts.read("follow-up", folder)
            alerts.send("finance-metrics", "follow-up", "caching naive", "next month over the 0.04 dollar budget", folder)   # once read, a new alert is allowed
            self.assertEqual(len(alerts.read("follow-up", folder)), 1)

    def test_the_owner_of_an_alert_comes_from_its_sender_and_owners_json_overrides_the_demo_ones(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            self.assertEqual(alerts.owner_mention("customer-issues", folder), "<@U0MAYA>")
            self.assertEqual(alerts.owner_mention("finance-metrics", folder), "<@U0LEO>")
            (folder / "owners.json").write_text('{"customer-issues": "U01ABC2DEF3"}', encoding="utf-8")
            self.assertEqual(alerts.owner_mention("customer-issues", folder), "<@U01ABC2DEF3>")
            self.assertEqual(alerts.owner_mention("finance-metrics", folder), "(no owner set)")

    def test_an_empty_inbox_points_to_the_direct_ask_and_an_inbox_with_alerts_does_not(self):
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "HERMES_ALERTS_DIR": d}
            read = [sys.executable, str(HERE.parent / "tools" / "alerts.py"), "read", "--agent", "follow-up"]
            empty = subprocess.run(read, capture_output=True, text=True, encoding="utf-8", timeout=30, env=env)
            self.assertEqual(empty.returncode, 0, empty.stderr)
            self.assertTrue(empty.stdout.startswith("no new alerts"))
            self.assertIn("Asking an owner directly", empty.stdout)
            alerts.send("customer-issues", "follow-up", "Harbor Lane", "no invoice for the March shipment", Path(d))
            full = subprocess.run(read, capture_output=True, text=True, encoding="utf-8", timeout=30, env=env)
            self.assertIn("follow-up-001", full.stdout)
            self.assertNotIn("Asking an owner directly", full.stdout)

    def test_unknown_agents_and_self_alerts_are_refused(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(SystemExit):
                alerts.send("customer-issues", "nobody", "s", "t" * 30, Path(d))
            with self.assertRaises(SystemExit):
                alerts.send("follow-up", "follow-up", "s", "t" * 30, Path(d))

    def test_text_on_stdin_keeps_dollar_signs(self):
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "HERMES_ALERTS_DIR": d}
            out = subprocess.run([sys.executable, str(HERE.parent / "tools" / "alerts.py"), "send", "--from", "finance-metrics", "--to", "follow-up",
                                  "--subject", "s", "--text", "-"], input="cost $0.1344 over $0.04\n", capture_output=True, text=True, encoding="utf-8", timeout=30, env=env)
            self.assertEqual(out.returncode, 0, out.stderr)
            self.assertIn("cost $0.1344 over $0.04", alerts.read("follow-up", Path(d))[0]["text"])


class CostSummary(unittest.TestCase):
    def test_top_three_by_cost_not_by_table_order_and_the_cached_share(self):
        text = cost_summary.summary("2026-11", REPORT)
        lines = text.splitlines()
        self.assertEqual(lines[1], "Total: $0.1759 across 20 calls")
        self.assertEqual([ln.split(" | ")[0].split(". ")[1] for ln in lines[3:6]], ["b-bench", "c-bench", "a-bench"])
        self.assertIn("$0.1200", lines[3])
        self.assertEqual(lines[6], "Prompt tokens served from cache: 30.00%")

    def test_over_budget_lists_only_lines_above_it_largest_first(self):
        over = [ln for ln in cost_summary.summary("2026-11", REPORT, over=0.04).splitlines() if ln.startswith("OVER BUDGET")]
        self.assertEqual(len(over), 2)
        self.assertTrue(over[0].endswith("b-bench | dear/two | 0.12 dollars"), over[0])
        self.assertTrue(over[1].endswith("c-bench | mid/three | 0.045 dollars"), over[1])
        self.assertNotIn("$", "\n".join(over))   # a dollar sign inside double quotes in a shell would be lost
        self.assertEqual([ln for ln in cost_summary.summary("2026-11", REPORT, over=0.12).splitlines() if ln.startswith("OVER BUDGET")], [])

    def test_the_channel_post_leaves_out_the_over_budget_lines_and_keeps_the_rest(self):
        full = cost_summary.summary("2026-11", REPORT, over=0.04)
        posted = cost_summary.without_over_lines(full)
        self.assertNotIn("OVER BUDGET", posted)
        self.assertEqual(posted.splitlines(), cost_summary.summary("2026-11", REPORT).splitlines())

    def test_a_report_without_a_total_is_an_error_and_unpriced_is_kept(self):
        with self.assertRaises(ValueError):
            cost_summary.parse_table("| Agent | Task |\n|---|---|\n")
        self.assertIn("UNPRICED: x (2 calls).", cost_summary.summary("2026-11", REPORT + "\nUNPRICED: x (2 calls).\n"))


class Sheets(unittest.TestCase):
    def test_commas_become_semicolons_and_the_tool_gets_one_row_per_call(self):
        self.assertEqual(sheets_cli.clean_cell("a, b\n c"), "a; b c")
        with tempfile.TemporaryDirectory() as d:
            fake = Path(d) / "fake_sheets.py"
            fake.write_text("import sys\nopen(sys.argv[0] + '.log', 'a', encoding='utf-8').write(' '.join(sys.argv[1:]) + '\\n')\nprint('appended')\n", encoding="utf-8")
            os.environ["GSHEETS_CMD"] = f'"{sys.executable}" "{fake}"'
            try:
                with contextlib.redirect_stdout(io.StringIO()):
                    sheets_cli.main(["add-row", "SHEET1", "Sheet1!A1:E1", "ParcelNest", "X", "post, with comma", "idea", "short video"])
            finally:
                del os.environ["GSHEETS_CMD"]
            self.assertEqual((Path(str(fake) + ".log")).read_text(encoding="utf-8").strip(),
                             "append SHEET1 Sheet1!A1:E1 --values ParcelNest,X,post; with comma,idea,short video")


class ClickUp(unittest.TestCase):
    def setUp(self):
        self._saved = {k: os.environ.get(k) for k in ("CLICKUP_API_BASE", "CLICKUP_API_TOKEN", "HERMES_HOME")}
        os.environ.pop("HERMES_HOME", None)

    def tearDown(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def test_create_then_read_back_and_list(self):
        with Served(clickup_standin.make_app()) as s:
            os.environ["CLICKUP_API_BASE"] = s.base + "/api/v2"
            os.environ["CLICKUP_API_TOKEN"] = "pk_test_token"
            created = clickup_cli.request("POST", f"/list/{clickup_standin.LIST_ID}/task", {"name": "Chase Harbor Lane invoice", "description": "third ask", "priority": 2})
            self.assertEqual(created["status"]["status"], "to do")
            got = clickup_cli.request("GET", f"/task/{created['id']}")
            self.assertEqual((got["name"], got["description"], got["priority"]), ("Chase Harbor Lane invoice", "third ask", 2))
            self.assertEqual(clickup_cli.task_line(got), f"{created['id']} [to do] Chase Harbor Lane invoice")
            self.assertEqual([t["id"] for t in clickup_cli.request("GET", f"/list/{clickup_standin.LIST_ID}/task")["tasks"]], [created["id"]])

    def test_a_bad_token_unknown_list_and_unknown_task_fail_with_the_http_status(self):
        with Served(clickup_standin.make_app()) as s:
            os.environ["CLICKUP_API_BASE"] = s.base + "/api/v2"
            os.environ["CLICKUP_API_TOKEN"] = "Bearer-not-pk"
            with self.assertRaises(SystemExit) as e:
                clickup_cli.request("GET", "/team")
            self.assertIn("401", str(e.exception))
            os.environ["CLICKUP_API_TOKEN"] = "pk_test_token"
            with self.assertRaises(SystemExit) as e:
                clickup_cli.request("POST", "/list/1/task", {"name": "x"})
            self.assertIn("404", str(e.exception))
            with self.assertRaises(SystemExit) as e:
                clickup_cli.request("GET", "/task/none")
            self.assertIn("404", str(e.exception))
            with self.assertRaises(SystemExit) as e:
                clickup_cli.request("POST", f"/list/{clickup_standin.LIST_ID}/task", {"description": "no name"})
            self.assertIn("400", str(e.exception))

    def test_the_token_goes_in_the_header_without_a_bearer_prefix(self):
        with Served(clickup_standin.make_app()) as s:
            os.environ["CLICKUP_API_BASE"] = s.base + "/api/v2"
            os.environ["CLICKUP_API_TOKEN"] = "pk_plain"
            self.assertEqual(clickup_cli.request("GET", "/team")["teams"][0]["id"], clickup_standin.TEAM["id"])


if __name__ == "__main__":
    unittest.main()
