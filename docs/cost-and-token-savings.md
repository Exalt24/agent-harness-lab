# Cost ledger and token savings: measured results

The README has the summary. This page has the full tables, the method and every limit. Numbers come from `bench/results/` and are printed by `npm run bench:table`.

The harness now counts what a model call costs, not only whether it was right.

* **Ledger.** `MeteredClient` wraps any model client and writes one line per call to a JSON Lines file: agent, task, model, prompt tokens, cached tokens and output tokens, exactly as the provider reported them. No dollar figure is stored. Cost is worked out when a report is built, from `pricing/prices.json`, so fixing a price fixes the history too. Each price has a source link, and the file records the date the prices were read (2026-11-27).
* **Monthly report.** `npm run cost-report -- --ledger bench/results --month 2026-11 --task-depth 2` prints cost per agent and per task, with calls, prompt, cached and output tokens. A model that is missing from the price table is named in an `UNPRICED` line, and `--strict` turns that into exit code 2, so a scheduled job cannot print a total that quietly leaves a model out.
* **Hermes session import.** `import-hermes` turns the session rows that `hermes sessions export` writes into ledger rows, so what the agents cost to run lands in the same report. See [docs/hermes-cron.md](docs/hermes-cron.md).
* **Dollars are list price times tokens.** They are not an invoice. The Gemini key used here is on the free tier and the Groq key is on its on-demand tier with daily limits, so nothing in these tables was billed at those rates.

## Three techniques, each against a baseline

Every table below is printed by `npm run bench:table` from the files in `bench/results/`, and each row can be rebuilt from the raw ledger next to it. All runs were made on 2026-11-27 with temperature 0.

### 1. Prompt layout for provider caching

Providers that cache a prompt match its start, so anything that changes on every request (a request id, a clock, a user name) has to come after the big stable block. The baseline puts a one line header with a request number and a timestamp in front of a handbook of about 7,700 tokens. The change moves the same header into the final user message. Same words, same questions, same model, temperature 0, requests alternating between the two layouts. `src/techniques/layout.ts` has both layouts and an offline `prefixStability` check (about 1.00 for the stable layout and about 0.00 for the header in front, pinned by tests).

Token counts from the provider and list price cost, per model, over the questions asked under both layouts (`bench/results/2026-11-27-caching-gemini.ledger.jsonl` and `...-caching-gemini-2-5-flash.ledger.jsonl`):

| Model | Questions asked under both layouts | Layout | Prompt tokens | Cached tokens | Calls with cached tokens | Output tokens | List price cost | Cost saved |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| gemini-2.5-flash | 8 | header in front | 61,424 | 0 | 0 | 456 | $0.0196 | baseline |
| gemini-2.5-flash | 8 | header after the stable block | 61,424 | 21,426 | 3 | 642 | $0.0142 | 27.2% |
| gemini-2.5-flash-lite | 8 | header in front | 61,424 | 0 | 0 | 18 | $0.00615 | baseline |
| gemini-2.5-flash-lite | 8 | header after the stable block | 61,424 | 21,465 | 3 | 18 | $0.00422 | 31.4% |
| gemini-3.5-flash-lite | 8 | header in front | 61,424 | 0 | 0 | 18 | $0.0185 | baseline |
| gemini-3.5-flash-lite | 8 | header after the stable block | 61,424 | 0 | 0 | 18 | $0.0185 | 0.0% |
| gemini-3.1-flash-lite | 8 | header in front | 61,424 | 0 | 0 | 18 | $0.0154 | baseline |
| gemini-3.1-flash-lite | 8 | header after the stable block | 61,424 | 28,539 | 7 | 18 | $0.00896 | 41.7% |
| gemini-3.6-flash | 6 | header in front | 46,068 | 0 | 0 | 1,075 | $0.0386 | baseline |
| gemini-3.6-flash | 6 | header after the stable block | 46,068 | 5,632 | 1 | 1,197 | $0.0352 | 8.7% |

The run on `gemini-2.5-flash` also saved its answers (`bench/results/2026-11-27-caching-gemini-2-5-flash.json`):

| Model | Layout | Prompt tokens | Cached tokens | Output tokens | List price cost | Cost saved | Answers correct (95% CI) | Same answer in both layouts |
|---|---|---:|---:|---:|---:|---:|---|---|
| gemini-2.5-flash | header in front | 61,424 | 0 (0 of 8 calls) | 456 | $0.0196 | baseline | 1/8 (2% to 47%) | 8 of 8 questions |
| gemini-2.5-flash | header after the stable block | 61,424 | 21,426 (3 of 8 calls) | 642 | $0.0142 | 27.2% | 1/8 (2% to 47%) |  |

The other four models were run first, and that run stopped on a daily quota error on the last model before it wrote its answers, so for them only the ledger rows survive and no quality figure is claimed. The instruction in that fixture said "Reply with the number only", and the models often gave a clause number instead of the value (both layouts gave the same wrong clause number, for example 69 instead of 33). That is why the 1 of 8 above says nothing about the models. What it does show is that the two layouts gave an identical answer in 8 of 8 pairs. The instruction now reads "Reply with the value only, not the clause number" and a test pins it; the saved runs predate that fix.

### 2. Trimming and rolling summary of a long history

A support desk log of 30 tickets (about 2,700 tokens) is followed by 12 questions, each about one ticket (4 early, 4 middle, 4 late in the log). Variants: the full log; `fitMessages` trimmed to a budget of 1,200 estimated tokens (oldest messages dropped); and a rolling summary of everything but the newest 12 messages, written by the same model, with that summary call counted in the variant's cost. Model `openai/gpt-oss-20b` on Groq (`bench/results/2026-11-27-trimming-1.json`).

Model openai/gpt-oss-20b, 1 history, 12 questions.

| Variant | Mean prompt tokens per question | Prompt tokens | Cached tokens | Output tokens | List price cost | Cost saved | Correct overall | Early | Middle | Late |
|---|---:|---:|---:|---:|---:|---:|---|---|---|---|
| full | 2,725 | 32,702 | 2,560 | 497 | $0.00251 | baseline | 12/12 (76% to 100%) | 4/4 (51% to 100%) | 4/4 (51% to 100%) | 4/4 (51% to 100%) |
| trim | 1,222 | 14,666 | 2,048 | 658 | $0.00122 | 51.3% | 5/12 (19% to 68%) | 1/4 (5% to 70%) | 0/4 (0% to 49%) | 4/4 (51% to 100%) |
| summary | 1,038 | 14,573 | 1,024 | 1,155 | $0.00140 | 44.1% | 10/12 (55% to 95%) | 4/4 (51% to 100%) | 2/4 (15% to 85%) | 4/4 (51% to 100%) |

### 3. Routing to a cheaper model with an escalation rule

32 generated tasks with computed answers (16 plain: classify a message, pull out an order number, add up an order; 16 that need several steps: a refund policy, a schedule with dependencies, a seating puzzle). Cheap tier `openai/gpt-oss-20b` at low reasoning effort, strong tier `qwen/qwen3.8-27b` at medium reasoning effort, both on Groq. Variants: everything on the strong tier; everything on the cheap tier; cascade (cheap first, escalate when the cheap answer is `ESCALATE`, empty or in the wrong shape); and a classifier that sends prompts that look complex (long, or with rule or constraint words) straight to the strong tier, then the same cascade for the rest. Cost is every call made for the task, escalations included.

| Variant | Run | Calls | List price cost | Cost per task | Cost saved | Correct (95% CI) | Plain tasks | Hard tasks | Sent to strong tier | Escalated after cheap | Accepted from cheap but wrong |
|---|---|---:|---:|---:|---:|---|---|---|---:|---:|---:|
| premium-only | routing-qwen-thinking | 32 | $0.0353 | $0.00110 | baseline | 32/32 (89% to 100%) | 16/16 (81% to 100%) | 16/16 (81% to 100%) | 32 | 0 | 0 |
| cheap-only | routing-qwen-no-thinking | 32 | $0.00134 | $0.00004 | 96.2% | 28/32 (72% to 95%) | 16/16 (81% to 100%) | 12/16 (51% to 90%) | 0 | 0 | 4 |
| cascade | routing-qwen-no-thinking | 32 | $0.00135 | $0.00004 | 96.2% | 29/32 (76% to 97%) | 16/16 (81% to 100%) | 13/16 (57% to 93%) | 0 | 0 | 3 |
| classifier-cascade | routing-qwen-thinking | 32 | $0.0244 | $0.00076 | 30.7% | 32/32 (89% to 100%) | 16/16 (81% to 100%) | 16/16 (81% to 100%) | 16 | 0 | 0 |

The strong tier run is `bench/results/2026-11-27-routing-qwen-thinking.json`. The cheap-only and cascade rows come from the first run, `bench/results/2026-11-27-routing-qwen-no-thinking.json`, because those two variants never call the strong tier. That first run is worth keeping on its own. Qwen answers without thinking unless a reasoning effort is sent, and in that mode the pricier model was the weaker one:

Cheap tier openai/gpt-oss-20b, strong tier qwen/qwen3.8-27b, 32 tasks.

| Variant | Run | Calls | List price cost | Cost per task | Cost saved | Correct (95% CI) | Plain tasks | Hard tasks | Sent to strong tier | Escalated after cheap | Accepted from cheap but wrong |
|---|---|---:|---:|---:|---:|---|---|---|---:|---:|---:|
| premium-only | routing-qwen-no-thinking | 32 | $0.0162 | $0.00051 | baseline | 15/32 (31% to 64%) | 12/16 (51% to 90%) | 3/16 (7% to 43%) | 32 | 0 | 0 |
| cheap-only | routing-qwen-no-thinking | 32 | $0.00134 | $0.00004 | 91.7% | 28/32 (72% to 95%) | 16/16 (81% to 100%) | 12/16 (51% to 90%) | 0 | 0 | 4 |
| cascade | routing-qwen-no-thinking | 32 | $0.00135 | $0.00004 | 91.6% | 29/32 (76% to 97%) | 16/16 (81% to 100%) | 13/16 (57% to 93%) | 0 | 0 | 3 |
| classifier-cascade | routing-qwen-no-thinking | 32 | $0.0133 | $0.00042 | 17.7% | 20/32 (45% to 77%) | 16/16 (81% to 100%) | 4/16 (10% to 49%) | 16 | 0 | 0 |

## What the three techniques say

* **Caching helped when the provider cached, and the provider did not always cache.** With the stable layout the cost fell by 31.4% (`gemini-2.5-flash-lite`), 27.2% (`gemini-2.5-flash`), 41.7% (`gemini-3.1-flash-lite`) and 8.7% (`gemini-3.6-flash`, 1 call of 6 hit the cache). `gemini-3.5-flash-lite` reported no cached tokens under either layout, so it saved 0.0%. These providers cache by themselves and say so after the fact, so the layout makes a hit possible and does not guarantee one. No layout cost more input than the baseline. The 3.6 Flash change in dollars is partly noise, because its hidden thinking tokens differ from call to call (1,075 against 1,197 output tokens over six questions).
* **Trimming halved the cost and broke the answers.** The trimmed log scored 5 of 12 against 12 of 12 for the full log, and it failed by inventing values (`$123.45`, `12345`, `$0.00`) as well as by saying it did not have them. By position it scored 1 of 4 early, 0 of 4 middle and 4 of 4 late, which is where the budget kept the log. The rolling summary kept 10 of 12 at 44.1% less cost. Both misses were delivery-day questions in the middle of the log, where the summary had dropped the days and the model answered that none was promised. With 12 questions the intervals are wide, and the early and middle failures of the trimmed log are the part that is not close.
* **Cheap first was cheap and sometimes wrong, and the escalation rule never fired.** The cascade cost 96.2% less than the strong tier and scored 29 of 32 against 32 of 32. The cheap model never answered `ESCALATE` and never broke the answer shape, so no task was escalated, and the 3 wrong answers (two refunds and a schedule) were all accepted. The rule is only as good as the cheap model's own doubt, and this model had none. The classifier path scored 32 of 32 at 30.7% less cost: it sent 16 of 16 hard tasks to the strong tier and 0 of 16 plain ones. Its cue words were written by me after seeing how these generated tasks read, so that perfect split says little about other traffic.
* **A pricier model is not a stronger one by default.** In its default mode the strong tier scored 15 of 32, below the cheap tier's 28 of 32, and it cost 12 times as much. Choosing a tier by price alone would have sent the hard tasks to the worse model.

## Limits of these measurements

* **Free and rate limited accounts.** The Gemini key is on the free tier (20 requests a day on the model that reported its limit) and the Groq key on its on-demand tier (200,000 tokens a day per model, 8,000 a minute). That set the sizes: 8 question pairs per Gemini model, one 30 ticket history with 12 questions, 32 routing tasks. Every interval above is wide. Nothing here shows a rate for any model.
* **A second trimming history was started and stopped** when the daily token limit ran out. Its 13 calls are in the ledger (`bench/results/2026-11-27-trimming-2.ledger.jsonl`) and in no table.
* **Quality for the caching runs.** One run lost its answers to a quota error (see above), the saved one has an ambiguous instruction, and the fix was not rerun because the daily request limits of the models that cache were used up. The caching rows are token and cost evidence, and the answer check is the 8 of 8 matching pairs.
* **Re-scored once.** The first scoring rule marked an answer such as `9 days` or `241.13 dollars` wrong. The rule was changed to accept one number with a unit and to reject a second number, and the saved answers of the trimming and routing runs were re-scored with `bench/rescore.ts` (7 trial scores changed in the trimming run, none in the others). No model was called again. The files carry a `rescored` note.
* **Dollars are list price.** Token counts are the provider's own. The price of a cached token and of a thinking token follows each provider's published page, read on 2026-11-27, and each price links to its page. The promotional prices of two Gemini models end on 2026-12-31.
* **Task names in the first ledgers were renamed.** The first runs wrote item level task names, and they were rewritten once to `technique/variant/item` so the report can group them. Tokens were not touched.
* **One machine, one day, temperature 0.** A rerun on another day can land elsewhere, most of all where a provider's cache decides the number.
* **OpenRouter was not run.** The key on this machine has no credit balance, so paid models were unavailable. The chat completions client is the one OpenRouter speaks, and its request and response handling is tested without a network, but no OpenRouter call was made.
