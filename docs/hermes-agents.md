# Hermes agents: hand-offs, Google Sheets, ClickUp and an MCP server

Five skills and one MCP server in [`hermes/`](../hermes), each run through the real `hermes` command. The raw output of every run is in [`docs/test-runs/`](test-runs). The messages, clients, orders, competitors and people in every run are made up.

## Three agents that hand work to a fourth

| Agent (a Hermes skill) | What it does | Where it reports |
|---|---|---|
| [`customer-issues`](../hermes/skills/customer-issues/SKILL.md) | Reads a client Slack channel and decides which client problems nobody resolved | one alert per open problem to `follow-up` |
| [`finance-metrics`](../hermes/skills/finance-metrics/SKILL.md) | Runs the monthly cost summary, posts it to the finance channel | one alert per agent and task line over a dollar budget to `follow-up` |
| [`follow-up`](../hermes/skills/follow-up/SKILL.md) | Reads its inbox once and asks the owner of each alert for a date in the follow-up channel | Slack |

The hand-off is a file inbox, [`hermes/tools/alerts.py`](../hermes/tools/alerts.py): one JSON line per alert, one file per receiving agent, a cursor so each alert is read once, and `hand-offs.log` that records every send and read. The agents read and post Slack with [`hermes/tools/slack_cli.py`](../hermes/tools/slack_cli.py), which needs only `channels:history` to read and `chat:write` to post.

[`hermes/live/run_handoff.py`](../hermes/live/run_handoff.py) seeds `#client-issues` with seven made-up messages (two problems nobody resolved, two resolved, one thanks), runs the three agents one after the other with `hermes -z` (one real agent turn each), and checks the result against what the data says must happen.

HANDOFF_RESULT

## Competitor Watch: content ideas into a Google Sheet

[`competitor-watch`](../hermes/skills/competitor-watch/SKILL.md) reads [`hermes/fixtures/competitor_posts.json`](../hermes/fixtures/competitor_posts.json), four made-up posts by two made-up competitors, writes one row per post (competitor, platform, the post cut to 12 words, our idea, format) and reads the sheet back. It never opens a competitor's account. The rows go through [`hermes/tools/sheets_cli.py`](../hermes/tools/sheets_cli.py), which calls a Sheets command line tool named by `GSHEETS_CMD`.

SHEETS_RESULT

## ClickUp: create a task and read it back

[`clickup-task`](../hermes/skills/clickup-task/SKILL.md) calls [`hermes/tools/clickup_cli.py`](../hermes/tools/clickup_cli.py): `POST /list/{id}/task`, then `GET /task/{id}`, with the personal token in the `Authorization` header as ClickUp documents. It ran against the ClickUp stand-in, because the ClickUp sign-up ended at a reCAPTCHA (see [`hermes-gateways.md`](hermes-gateways.md)).

CLICKUP_RESULT

## An MCP server of our own

[`hermes/mcp/cost_ledger_mcp.ts`](../hermes/mcp/cost_ledger_mcp.ts) is a stdio MCP server in about 100 lines with no dependency beyond Node and this repository: `initialize`, `ping`, `tools/list` and `tools/call`, with two tools, `cost_report` and `top_costs`. It sits next to the `enterprise-rag` server that Hermes already had. Six tests in [`tests/hermes_mcp.test.ts`](../tests/hermes_mcp.test.ts) run it over real stdio.

```
hermes mcp add cost-ledger --command node --args <path>/hermes/mcp/cost_ledger_mcp.ts
hermes mcp test cost-ledger
```

[`docs/test-runs/hermes-mcp-test.txt`](test-runs/hermes-mcp-test.txt) holds `hermes mcp list` (both servers enabled) and the `hermes mcp test` output: connected in about one second, two tools discovered.

MCP_AGENT_RESULT
