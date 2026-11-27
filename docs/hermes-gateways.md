# Hermes Agent gateways: Slack, WhatsApp and the monthly report in a channel

Hermes Agent 2026.9.24 talks to Slack and WhatsApp through gateway adapters. This page says what was run for each, against what, and what was not run. The code is in [`hermes/`](../hermes), the raw output of every run is in [`docs/test-runs/`](test-runs).

| Gateway | Ran against | Saved runs |
|---|---|---|
| Slack | a real free workspace, `dacruz-hermes-lab`, through plain `hermes gateway run`; also a local stand-in for the offline tests and the container check | [`slack-real-roundtrip.txt`](test-runs/slack-real-roundtrip.txt), [`slack-real-cron-delivery.txt`](test-runs/slack-real-cron-delivery.txt), [`hermes-handoff-real-slack.txt`](test-runs/hermes-handoff-real-slack.txt); earlier stand-in runs [`slack-roundtrip.txt`](test-runs/slack-roundtrip.txt), [`slack-cron-delivery.txt`](test-runs/slack-cron-delivery.txt) |
| ClickUp (a skill, not a gateway) | a real free workspace, also named `dacruz-hermes-lab` | [`clickup-real-task.txt`](test-runs/clickup-real-task.txt); earlier stand-in run [`clickup-task.txt`](test-runs/clickup-task.txt) |
| WhatsApp Business Cloud API | a local stand-in written from Meta's documentation | [`whatsapp-roundtrip.txt`](test-runs/whatsapp-roundtrip.txt) |

The limits that apply to every real run: a free plan, one workspace of each kind, one machine, one human member, and a 9 billion parameter local model (`qwen3.5:9b` served by Ollama with a 65,536 token window, because Hermes sends a prompt of about 14,000 tokens and Ollama's default window is too small for it).

## Slack, real workspace

### What was set up

The first attempt, a sign-up with an email address, stopped at a reCAPTCHA and the Google route stopped at a phone prompt for the account used then. Nothing was clicked or worked around. The second attempt used "Continue with Google" with a general purpose Google account that was already signed in to a browser profile on this machine. Google showed its account chooser and a consent screen and nothing else, and Slack went straight to naming the workspace. No human check appeared on that route, and no card was asked for.

* A free workspace named `dacruz-hermes-lab`. Slack starts a new workspace on a 30 day trial of its paid plan that reverts to the free plan when it ends; on the plan page the free plan was chosen. The free plan keeps 90 days of message history and 10 app integrations.
* An app created from [`hermes/slack-app-manifest.json`](../hermes/slack-app-manifest.json): Socket Mode on, the eight bot scopes in [`hermes-hardening.md`](hermes-hardening.md) (`chat:write`, `channels:history`, `channels:read`, `im:history`, `im:read`, `im:write`, `app_mentions:read`, `users:read`), and the events `app_mention`, `message.channels` and `message.im`. Hermes' own manifest asks for seventeen scopes and many slash commands; this one holds only what the agents use.
* An app level token with `connections:write`, and the bot token that the install produced. Both went into a git ignored secrets folder and into the `.env` of a throwaway Hermes home, and nowhere else: not into the repository, a document or a saved run.
* Four public channels with the app added to each: `#client-issues`, `#finance`, `#follow-up` and `#hermes-chat`.

The Hermes home held a config that points the model at Ollama (`provider: custom`, `base_url: http://localhost:11434/v1`), the five skills of this repository and the cost-report skill, the two Slack tokens and `SLACK_ALLOWED_USERS` set to the one human member.

```
hermes gateway run        # plain hermes: no hermes/launch_with_standins.py, no SLACK_API_BASE
```

On start the gateway connected over Socket Mode. Besides a note from `slack_bolt` that its token argument goes unused, the only warning was that group DMs would not work, because the app has no `mpim:history` scope and no `message.mpim` event, which is the point of leaving them out.

### A person's message answered by an agent

The channel needs an @mention of the app, Hermes' default. A person typed this in the Slack web client in `#hermes-chat`, with the mention picker: "in one sentence: what does a Follow-up agent do for a team?". [`hermes/live/slack_roundtrip.py --real`](../hermes/live/slack_roundtrip.py) read the channel through the Web API with the bot token, waited for the first message from a person, then for the bot's reply in that message's thread.

[`docs/test-runs/slack-real-roundtrip.txt`](test-runs/slack-real-roundtrip.txt): the app answered in the thread, in one sentence: "The *Follow-up agent* receives alerts from Customer Issues and Finance agents, then asks each owner for a deadline in the follow-up Slack channel to ensure deadlines are met." The sentence matches the description line of the Follow-up skill.

What this does not show: Slack does not report which Web API calls the gateway made, so the call counts and the refused optional status calls that the stand-in run listed are not available for the real run. Only one message was sent.

### The monthly cost report delivered to a channel

[`hermes/tools/cost_summary.py`](../hermes/tools/cost_summary.py) runs the report command of this repository and prints the short Slack version: the month, the total, the three most expensive lines and the cached share. A Hermes cron job runs it before the agent, and the agent answers with those lines:

```
hermes cron create "0 8 1 * *" "The computed monthly summary is above. Answer with exactly those lines, in the same order and with the same figures, and add nothing." \
  --name "Monthly AI cost report" --script cost_summary.py --workdir <this repository> --deliver slack:<id of #finance> --timezone Asia/Manila
hermes cron run "Monthly AI cost report"
```

[`docs/test-runs/slack-real-cron-delivery.txt`](test-runs/slack-real-cron-delivery.txt) shows the job and the message that arrived in `#finance` of the real workspace, read back with the bot token: total $0.4198 across 343 calls, and the three lines, which match the table `reports/cost-2026-11.md` is built from. The job was fired with `hermes cron run`. Its first scheduled run is 2026-12-01 08:00 Manila time and has not happened yet.

Why the figures come from a script: the first version asked the 9 billion parameter model to pick the three most expensive rows out of the table itself. Over two runs it summed rows into a figure that is not in the table ($0.4247) and picked the wrong three. A script ranks the rows, and the model only forwards them.

### The three-agent hand-off on real channels

[`hermes/live/run_handoff.py --real`](../hermes/live/run_handoff.py) runs the same seven checks as the stand-in runs, with the three channel ids given. A real workspace cannot be reset, so the script reads only what was posted after it started. The seven client messages are made up, and they were posted by the app itself, because the workspace has one human member and the clients and people in them do not exist. The alert owners are the made-up ids `U0MAYA` and `U0LEO`, so their mentions in `#follow-up` notify nobody.

[`docs/test-runs/hermes-handoff-real-slack.txt`](test-runs/hermes-handoff-real-slack.txt): Customer Issues read `#client-issues` and alerted for the two open problems (Harbor Lane Goods and Bluefin Retail) and not for the resolved ones; Finance and Metrics posted the cost summary to `#finance` and alerted for the two over-budget lines; Follow-up read all four alerts once and posted four reminders in `#follow-up`. All seven checks passed. Each agent turn took 11 to 15 seconds.

This was one run. The stand-in runs in [`hermes-agents.md`](hermes-agents.md) showed that a 9 billion parameter model slips about one run in five on this task, so one pass on real channels is not a pass rate. The run was not repeated because the real `#client-issues` channel now holds the seed messages and a second seed would show the agent every message twice.

## Built and tested against stand-ins written from the vendors' documentation

The stand-ins stay in the repository. The offline tests and the container check in [`hermes-hardening.md`](hermes-hardening.md) use them, and WhatsApp has nothing else to run against.

| Stand-in | Written from | Speaks |
|---|---|---|
| [`hermes/standins/slack_standin.py`](../hermes/standins/slack_standin.py) | Slack's Socket Mode and Web API pages | `apps.connections.open`, the WebSocket `hello` and `events_api` envelopes with acknowledgements, `auth.test`, `chat.postMessage`, `conversations.history`, `conversations.list`, `conversations.info`, `users.info`, `users.conversations`, per method bot scopes (`missing_scope`) |
| [`hermes/standins/whatsapp_cloud_standin.py`](../hermes/standins/whatsapp_cloud_standin.py) | Meta's Cloud API pages | `POST /{version}/{phone-number-id}/messages` for text and read receipts, Graph error 190 for a bad token and 100 for a bad phone number id |
| [`hermes/standins/clickup_standin.py`](../hermes/standins/clickup_standin.py) | ClickUp's API v2 reference | `/team`, `POST` and `GET` on `/list/{id}/task`, `GET /task/{id}`, `Authorization` header without a prefix, 401 `OAUTH_019` for a bad token |

Hermes' adapters are not changed. [`hermes/launch_with_standins.py`](../hermes/launch_with_standins.py) starts the real `hermes` command in a process where `slack_sdk` takes its base address from `SLACK_API_BASE` and the WhatsApp adapter's calls to `graph.facebook.com` go to `GRAPH_API_BASE`. It refuses any address that is not localhost. The handshake, the event routing, the agent turn and the reply are Hermes' own code. The real Slack run above did not use it.

The stand-ins and the tools have 29 offline Python tests (`python -m unittest discover -s hermes/tests`) and the MCP server has 6 in `npm test`; both run in CI.

The first Slack round trip ran against the stand-in, with the same model and window: [`docs/test-runs/slack-roundtrip.txt`](test-runs/slack-roundtrip.txt) counts what the gateway sent for that one message: 1 `apps.connections.open`, 1 envelope acknowledged, 1 `chat.postMessage`, and 10 `agents.sessions.setStatus` calls that were refused for the missing optional scope (`assistant:write`). The stand-in's per method scope check is how the eight scopes were chosen before a real app existed; the real app then ran on those same eight. The Hermes manifest also asks for `files:read`, `files:write`, `groups:*`, `mpim:*`, `reactions:read` and `commands`; a deployment that does not use files, private channels, group DMs, reactions or slash commands leaves them out.

## WhatsApp

The Hermes WhatsApp gateway that pairs a phone (the Baileys bridge) was not run. Pairing needs a QR scan on a phone, the only WhatsApp number linked on this machine is a personal one with real contacts, and Hermes' own guide says to use a dedicated number and not to automate messages to people who did not write first.

The Business Cloud API adapter (`whatsapp_cloud`) was run instead, against the Graph stand-in, with made-up numbers in the 1555 range and no real chat. [`hermes/live/whatsapp_roundtrip.py`](../hermes/live/whatsapp_roundtrip.py) does what Meta does: the subscription handshake (`hub.challenge`), a webhook signed with the app secret in `X-Hub-Signature-256`, and a check that a wrong signature gets 401. [`docs/test-runs/whatsapp-roundtrip.txt`](test-runs/whatsapp-roundtrip.txt): the handshake echoed the challenge, the wrong signature got 401, the right one 200, and the agent's answer went out as a Graph API text message to the made-up number. The gateway also sent read receipts (`read` payloads). Two things learned on the way: the first message from a new number makes Hermes send a "no home channel" notice, so a deployment sets `WHATSAPP_CLOUD_HOME_CHANNEL`; and a gateway killed in the middle of a turn left an admitted request in its state that made the next turn fail with `admission_conflict`, which a fresh Hermes home cleared.

## What was not run live

* WhatsApp, in both forms above. A real run needs a Meta developer account and a phone number, which is a verification only a person with a phone can pass.
* A second real hand-off run, and any run with more than one human in the workspace.
* The scheduled fire of the cost report job on the 1st of the month.
* Nothing here says how the gateway behaves on a paid Slack plan, in a workspace with many channels and members, or under a rate limit.
