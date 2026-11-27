# Hermes agents: hand-offs, Google Sheets, ClickUp and an MCP server

Five skills and one MCP server in [`hermes/`](../hermes), each run through the real `hermes` command. The raw output of every run is in [`docs/test-runs/`](test-runs). The messages, clients, orders, competitors and people in every run are made up. The Slack and ClickUp runs happened in real free workspaces (see [`hermes-gateways.md`](hermes-gateways.md)); the content in them is still made up.

## Three agents that hand work to a fourth

| Agent (a Hermes skill) | What it does | Where it reports |
|---|---|---|
| [`customer-issues`](../hermes/skills/customer-issues/SKILL.md) | Reads a client Slack channel and decides which client problems nobody resolved | one alert per open problem to `follow-up` |
| [`finance-metrics`](../hermes/skills/finance-metrics/SKILL.md) | Runs the monthly cost summary, posts it to the finance channel | one alert per agent and task line over a dollar budget to `follow-up` |
| [`follow-up`](../hermes/skills/follow-up/SKILL.md) | Reads its inbox once and asks the owner of each alert for a date in the follow-up channel | Slack |

The hand-off is a file inbox, [`hermes/tools/alerts.py`](../hermes/tools/alerts.py): one JSON line per alert, one file per receiving agent, a cursor so each alert is read once, and `hand-offs.log` that records every send and read. The agents read and post Slack with [`hermes/tools/slack_cli.py`](../hermes/tools/slack_cli.py), which needs only `channels:history` to read and `chat:write` to post.

[`hermes/live/run_handoff.py`](../hermes/live/run_handoff.py) seeds `#client-issues` with seven made-up messages (two problems nobody resolved, two resolved, one thanks), runs the three agents one after the other with `hermes -z` (one real agent turn each), and checks the result against what the data says must happen.

Five runs against the Slack stand-in are saved as [`docs/test-runs/hermes-handoff-run-1.txt`](test-runs/hermes-handoff-run-1.txt) to `-5.txt`. The agents ran on `qwen3.5:9b` served by Ollama on the same machine, with the 65,536 token window Hermes needs. Each turn took 7 to 14 seconds. Each file shows the seeded messages, every agent's answer, what landed in `#finance` and `#follow-up`, the hand-off log and seven checks.

**Result: four of the five runs passed all seven checks. Run 2 failed three:** Customer Issues found one of the two open problems and the Finance agent sent no alerts. A 9 billion parameter model slips about one run in five on this task, and the earlier runs on the way here slipped more often. Each slip that was the same kind of mistake got a fix in code, not in the prompt: a mention typed as `@U0MAYA` or `<U0MAYA>` is turned into `<@U0MAYA>` by `slack_cli.py`; a channel name where an id belongs is refused; an alert whose text the shell cut to a few characters, and a repeat of an alert still unread, are refused by `alerts.py`; the owner of each alert is printed by `alerts.py read` instead of being looked up by the agent; and the cost summary is posted by `cost_summary.py --post`, so a model cannot post only some of its lines.

**The hand-off on real Slack channels.** The same script ran once with `--real` against the real workspace `dacruz-hermes-lab`, with the real `#client-issues`, `#finance` and `#follow-up` channels and the same model: [`docs/test-runs/hermes-handoff-real-slack.txt`](test-runs/hermes-handoff-real-slack.txt). All seven checks passed. Customer Issues alerted for Harbor Lane Goods and Bluefin Retail, Finance and Metrics posted the summary to `#finance` and alerted for two over-budget lines, and Follow-up posted four reminders in `#follow-up`. Two differences from the stand-in runs: the seven client messages were posted by the app (the workspace has one human member), and the owners `U0MAYA` and `U0LEO` are made-up ids, so the mentions notify nobody. It is one run, not a pass rate, and it was not repeated because the real client channel now holds the seed messages.

## Competitor Watch: content ideas into a Google Sheet

[`competitor-watch`](../hermes/skills/competitor-watch/SKILL.md) reads [`hermes/fixtures/competitor_posts.json`](../hermes/fixtures/competitor_posts.json), four made-up posts by two made-up competitors, writes one row per post (competitor, platform, the post cut to 12 words, our idea, format) and reads the sheet back. It never opens a competitor's account. The rows go through [`hermes/tools/sheets_cli.py`](../hermes/tools/sheets_cli.py), which calls a Sheets command line tool named by `GSHEETS_CMD`.

[`docs/test-runs/competitor-watch-sheet.txt`](test-runs/competitor-watch-sheet.txt) holds the agent's answer and a fresh read of the sheet made after the agent finished: the header row and four rows, one per post, each idea in our own words. The sheet is a private Google Sheet in a personal Drive, so its id is replaced by `<sheet id>` in the saved output.

The first attempt wrote nothing. The terminal of the Hermes agent has the Hermes virtualenv first on `PATH`, and that Python has no Google client libraries, so `gsheets.py` failed on its import. `GSHEETS_CMD` now names the interpreter that has them. The agent first said it had written the rows, and the read back showed it had not, which is why the skill says not to claim a row before the read back shows it.

## ClickUp: create a task and read it back

[`clickup-task`](../hermes/skills/clickup-task/SKILL.md) calls [`hermes/tools/clickup_cli.py`](../hermes/tools/clickup_cli.py): `POST /list/{id}/task`, then `GET /task/{id}`, with the personal token in the `Authorization` header as ClickUp documents.

**Run against real ClickUp.** A free workspace named `dacruz-hermes-lab` was made with "Continue with Google" (the email sign-up had stopped at a reCAPTCHA; the Google route showed none, and no card was asked for), a list named `Hermes follow-ups`, and a personal API token that expires after 90 days. The token is in a git ignored secrets folder and in the `.env` of a throwaway Hermes home, and in no saved run. The agent was told to put a follow-up task for a made-up client (Harbor Lane Goods, a March invoice) into the list, with high priority.

[`docs/test-runs/clickup-real-task.txt`](test-runs/clickup-real-task.txt): the agent created task `14zryurvde6` ("Harbor Lane Goods March invoice follow-up", status `to do`) in the real list, and a separate `list-tasks` call and a `get-task` call made after the agent finished return it, with the description the agent wrote. A direct API read also showed priority `high` and the list name. Ids and names in the run are the real workspace's.

**Earlier run against the ClickUp stand-in**, kept because the offline tests use the stand-in: [`docs/test-runs/clickup-task.txt`](test-runs/clickup-task.txt) shows task `86000001` in the stand-in's list `901000001`. The stand-in answers 401 `OAUTH_019` to a token that does not start with `pk_` and 404 for an unknown list or task, as ClickUp documents; three offline tests cover those cases.

Limits: one task, one list, one run, a free workspace with one member, and the 9 billion parameter model. The skill was not tried against a list with custom fields or required statuses.

## An MCP server of our own

[`hermes/mcp/cost_ledger_mcp.ts`](../hermes/mcp/cost_ledger_mcp.ts) is a stdio MCP server in about 100 lines with no dependency beyond Node and this repository: `initialize`, `ping`, `tools/list` and `tools/call`, with two tools, `cost_report` and `top_costs`. It sits next to the `enterprise-rag` server that Hermes already had. Six tests in [`tests/hermes_mcp.test.ts`](../tests/hermes_mcp.test.ts) run it over real stdio.

```
hermes mcp add cost-ledger --command node --args <path>/hermes/mcp/cost_ledger_mcp.ts
hermes mcp test cost-ledger
```

[`docs/test-runs/hermes-mcp-test.txt`](test-runs/hermes-mcp-test.txt) holds `hermes mcp list` (both servers enabled) and the `hermes mcp test` output: connected in about one second, two tools discovered.

The agent used it. With the server registered in the Hermes home, [`docs/test-runs/hermes-mcp-agent-call.txt`](test-runs/hermes-mcp-agent-call.txt) lists the tool calls of the session: `tool_describe` on `mcp__cost_ledger__top_costs`, then `tool_call` of it with `{"month": "2026-11", "n": 2}`, and the two lines in the answer are the ones the server returns. An earlier attempt had saved the server disabled, because `--connect-timeout` was placed after `--args` and became part of the server's arguments, and that attempt's agent read the source and ran the script itself, so it is not counted. Put `--connect-timeout` before `--args`.
