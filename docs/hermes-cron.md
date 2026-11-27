# The monthly cost report as a Hermes Agent scheduled job

The skill in [`skills/cost-report/SKILL.md`](../skills/cost-report/SKILL.md) is a plain Markdown Agent Skill. Hermes Agent 2026.9.24 loads it, runs the report command from it and answers with a short summary. A scheduled job fires it on the first of each month.

## Setup that was run

```bash
# copy the skill into the Hermes home, then check Hermes lists it
cp -r skills/cost-report "$HERMES_HOME/skills/cost-report"
hermes skills list

# a provider key in the Hermes home, outside this repository
echo "GEMINI_API_KEY=..." >> "$HERMES_HOME/.env"

# the job: 08:00 on the 1st, Manila time, in this repository, output kept in the Hermes home
hermes cron create "0 8 1 * *" \
  "Run the monthly cost report for the current month, exactly as the cost-report skill describes, and reply with the short summary it asks for." \
  --name "Monthly AI cost report" --skill cost-report --workdir /path/to/agent-harness-lab \
  --deliver local --provider gemini --model gemini-3-flash-preview --timezone Asia/Manila

hermes gateway run        # agent jobs execute inside the gateway
hermes cron run "Monthly AI cost report"
hermes cron runs
```

`--deliver local` keeps the answer under `$HERMES_HOME/cron/output/<job id>/`. The skill also saves the full report to `reports/cost-<month>.md` in this repository.

## What the run shows

`hermes cron list` after the job was created:

```
1dcbe9aa2030 [active]
  Name:      Monthly AI cost report
  Schedule:  0 8 1 * *
  Next run:  2026-12-01T08:00:00+08:00
  Deliver:   local
  Skills:    cost-report
  Timezone:  Asia/Manila
  Last run:  2026-11-28T02:12:14+08:00  ok
```

The job was fired three times by hand with `hermes cron run` on 2026-11-28 (the 08:00 on the 1st fire has not come yet). `hermes cron runs` lists two as `completed` and one as `failed`: the free tier of the Gemini key allows 5 requests a minute, the second run hit that limit and Hermes recorded the error, after making 8 API calls that are counted in the cost below. The third run, a minute later, completed. The answer the agent wrote for that run is kept in the Hermes home as `cron/output/1dcbe9aa2030/2026-11-28_02-12-14.md`:

```
The monthly cost report for 2026-11 is complete.

Month 2026-11 total cost $0.2854 list price, 320 calls
caching-bench | caching/gemini-3.6-flash:naive: $0.0450
routing-bench | routing-qwen-thinking/premium-only: $0.0353
caching-bench | caching/gemini-3.6-flash:stable: $0.0352
Prompt tokens served from cache: 11.84%
Path of saved file: reports/cost-2026-11.md
```

The file it saved, [`reports/cost-2026-11.md`](../reports/cost-2026-11.md), is byte for byte what `node src/cost/cli.ts report --ledger bench/results --month 2026-11 --task-depth 2 --format md --strict` prints (checked with `diff` on 2026-11-28). The figures in the answer match that table. The total was $0.2854 at the time of the run, before the three sessions of this job itself were added to the ledger.

## What the job costs to run

The agent runs the command, saves the file and writes the summary, and that costs tokens. `hermes sessions export --source cron --format jsonl <file>` writes Hermes' own token counts, and `import-hermes` turns them into ledger rows:

```
node src/cost/cli.ts import-hermes --sessions cron_sessions.jsonl --ledger bench/results/2026-11-hermes.ledger.jsonl --agent hermes-cost-report --task hermes/monthly-report
```

The three sessions came to 23 API calls, 504,313 prompt tokens of which 378,457 were served from cache, and 17,518 output tokens: $0.1344 at list price for `gemini-3-flash-preview`, between $0.03 and $0.06 a run (the one in the answer above was 11 calls). Hermes puts its own estimate on each session, and the dollars from our price table match it to the millionth of a dollar for the first session (a test pins that). Most of the output is the agent writing the whole report into the file.

That is a lot to pay for a report that a script can print for nothing. The same report runs with no model at all as `hermes cron create ... --no-agent --script <script>`, where the script's output is delivered as it is. The skill is the right shape when the job also has to read the numbers and decide what to say, such as flagging the one agent whose cost doubled.

## Messaging gateway

No Slack gateway was connected, and no message was sent anywhere.

* `python Operations/tools/secret_lookup.py slack` on this machine matches no stored Slack workspace, bot token or app token. It matches two memory notes about other tools.
* Hermes' Slack gateway runs in Socket Mode and needs two tokens that someone with admin rights in a Slack workspace has to create: a bot token starting `xoxb-` and an app token starting `xapp-` (its own guide, `website/docs/user-guide/messaging/slack.md`). `hermes slack manifest` prints the app manifest for that step.
* Creating a new workspace would also need an email confirmation code and a signed in admin session in a browser, and that was not done.

The job delivers to `local` for that reason. Changing it to Slack later is `hermes cron edit "Monthly AI cost report" --deliver slack:<channel id>` once the two tokens are in the Hermes home `.env`.
