# Hermes Agent gateways: Slack, WhatsApp and the monthly report in a channel

Hermes Agent 2026.9.24 talks to Slack and WhatsApp through gateway adapters. This page says what was run for each, against what, and what was not run. The code is in [`hermes/`](../hermes), the raw output of every run is in [`docs/test-runs/`](test-runs).

## Built and tested against stand-ins written from the vendors' documentation

A real Slack workspace needs a sign-up that ends in a human check, and a WhatsApp Business account needs a Meta developer account and a phone number. Both stopped at a screen only a person can pass (see the last section). So each gateway was run against a local stand-in server that speaks the vendor's documented protocol:

| Stand-in | Written from | Speaks |
|---|---|---|
| [`hermes/standins/slack_standin.py`](../hermes/standins/slack_standin.py) | Slack's Socket Mode and Web API pages | `apps.connections.open`, the WebSocket `hello` and `events_api` envelopes with acknowledgements, `auth.test`, `chat.postMessage`, `conversations.history`, `conversations.list`, `conversations.info`, `users.info`, `users.conversations`, per method bot scopes (`missing_scope`) |
| [`hermes/standins/whatsapp_cloud_standin.py`](../hermes/standins/whatsapp_cloud_standin.py) | Meta's Cloud API pages | `POST /{version}/{phone-number-id}/messages` for text and read receipts, Graph error 190 for a bad token and 100 for a bad phone number id |
| [`hermes/standins/clickup_standin.py`](../hermes/standins/clickup_standin.py) | ClickUp's API v2 reference | `/team`, `POST` and `GET` on `/list/{id}/task`, `GET /task/{id}`, `Authorization` header without a prefix, 401 `OAUTH_019` for a bad token |

Hermes' adapters are not changed. [`hermes/launch_with_standins.py`](../hermes/launch_with_standins.py) starts the real `hermes` command in a process where `slack_sdk` takes its base address from `SLACK_API_BASE` and the WhatsApp adapter's calls to `graph.facebook.com` go to `GRAPH_API_BASE`. It refuses any address that is not localhost. The handshake, the event routing, the agent turn and the reply are Hermes' own code.

The stand-ins and the tools have 29 offline Python tests (`python -m unittest discover -s hermes/tests`) and the MCP server has 6 in `npm test`; both run in CI.

## Slack: a person's message answered by an agent

The gateway ran with the model `qwen3.5:9b` served by Ollama on the same machine (Hermes sends its prompt of about 14,000 tokens, so the model was given a 65,536 token window with `PARAMETER num_ctx`; at the server's default window Hermes' own error message said the request was too large). The Hermes `.env` held the two token variables from Hermes' Slack guide, `SLACK_BOT_TOKEN` and `SLACK_APP_TOKEN`, with stand-in values.

```
hermes gateway run        # through hermes/launch_with_standins.py, SLACK_API_BASE=http://127.0.0.1:8790/api/
python hermes/live/slack_roundtrip.py "Hi Hermes, in one sentence: what does a Follow-up agent do for a team?"
```

Raw output, [`docs/test-runs/slack-roundtrip.txt`](test-runs/slack-roundtrip.txt): a made-up person posts in `#general`, the gateway receives the Socket Mode envelope, acknowledges it, runs an agent turn and posts the answer in the thread. The file also counts what the gateway sent to the stand-in for that one message: 1 `apps.connections.open`, 1 envelope acknowledged, 1 `chat.postMessage`, and 10 `agents.sessions.setStatus` calls that were refused for the missing optional scope.

The stand-in held a token with only these bot scopes: `chat:write`, `channels:history`, `channels:read`, `im:history`, `im:read`, `im:write`, `app_mentions:read`, `users:read`. Hermes' own manifest asks for seventeen. With the eight, the round trip worked and the only calls the stand-in refused with `missing_scope` were the optional working status line (`assistant:write`). The Hermes manifest also asks for `files:read`, `files:write`, `groups:*`, `mpim:*`, `reactions:read` and `commands`; a deployment that does not use files, private channels, group DMs, reactions or slash commands leaves them out.

## Slack: the monthly cost report delivered to a channel

[`hermes/tools/cost_summary.py`](../hermes/tools/cost_summary.py) runs the report command of this repository and prints the short Slack version: the month, the total, the three most expensive lines and the cached share. A Hermes cron job runs it before the agent, and the agent answers with those lines:

```
hermes cron create "0 8 1 * *" "The computed monthly summary is above. Answer with exactly those lines, in the same order and with the same figures, and add nothing." \
  --name "Monthly AI cost report" --script cost_summary.py --workdir <this repository> --deliver slack:C0FINANCE --timezone Asia/Manila
hermes cron run "Monthly AI cost report"
```

[`docs/test-runs/slack-cron-delivery.txt`](test-runs/slack-cron-delivery.txt) shows the job and the message in `#finance`: total $0.4198 across 343 calls, and the three lines, which match the table `reports/cost-2026-11.md` is built from.

Why the figures come from a script: the first version asked the 9 billion parameter model to pick the three most expensive rows out of the table itself. Over two runs it summed rows into a figure that is not in the table ($0.4247) and picked the wrong three. A script ranks the rows, and the model only forwards them.

## WhatsApp

The Hermes WhatsApp gateway that pairs a phone (the Baileys bridge) was not run. Pairing needs a QR scan on a phone, the only WhatsApp number linked on this machine is a personal one with real contacts, and Hermes' own guide says to use a dedicated number and not to automate messages to people who did not write first.

The Business Cloud API adapter (`whatsapp_cloud`) was run instead, against the Graph stand-in, with made-up numbers in the 1555 range and no real chat. [`hermes/live/whatsapp_roundtrip.py`](../hermes/live/whatsapp_roundtrip.py) does what Meta does: the subscription handshake (`hub.challenge`), a webhook signed with the app secret in `X-Hub-Signature-256`, and a check that a wrong signature gets 401. [`docs/test-runs/whatsapp-roundtrip.txt`](test-runs/whatsapp-roundtrip.txt): the handshake echoed the challenge, the wrong signature got 401, the right one 200, and the agent's answer went out as a Graph API text message to the made-up number. The gateway also sent read receipts (`read` payloads). Two things learned on the way: the first message from a new number makes Hermes send a "no home channel" notice, so a deployment sets `WHATSAPP_CLOUD_HOME_CHANNEL`; and a gateway killed in the middle of a turn left an admitted request in its state that made the next turn fail with `admission_conflict`, which a fresh Hermes home cleared.

## What was not run live, and the exact screen that stopped it

* Slack workspace sign-up (`slack.com/get-started`) with the email address on file ends in a Google reCAPTCHA, "I'm not a robot", under the Continue button. The Google sign-in route asks for a tap on the phone ("Check your phone: tap Yes on the notification") or a security code from the phone's Settings app. Neither check was clicked or worked around.
* ClickUp sign-up (`app.clickup.com/signup`) shows the same reCAPTCHA above "Sign up with Email". Its Google button needs the same phone check. The ClickUp skill therefore ran against the stand-in, see [`hermes-agents.md`](hermes-agents.md).
* No message went to any real Slack workspace, WhatsApp number or ClickUp account.
