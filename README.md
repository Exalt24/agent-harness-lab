# agent-harness-lab

[![CI](https://github.com/Exalt24/agent-harness-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Exalt24/agent-harness-lab/actions/workflows/ci.yml)

A small TypeScript agent harness with loop guards and an eval that scores a model with confidence intervals, plus a token cost ledger and four measured ways to cut cost.

![Terminal replay: npm run mutants reports 18 guards removed and 18 caught, then npm test scrolls to 187 passing, then the mutants run again](docs/demo.gif)

*A replay of real output from `npm test` (187 of 187 pass) and `npm run mutants` (18 guards removed one at a time, all 18 caught), captured 2026-10-24. [Full quality mp4](docs/demo.mp4).*

## What it is and why

Running agents on small local models fails in quiet ways. A server answers 200 with half the prompt cut. A model drops a tool call. A big tool result is trimmed and the model invents the missing part. This repo is a clean room harness that turns each of those failures into code you can test. It adds an eval runner that says how often a model really gets a task right, with an interval. The runner keeps broken trials out of the score.

The only runtime dependency is `zod`. There is no framework and no build step: Node 22.18 or newer runs the TypeScript files directly, and TypeScript is used for `npm run typecheck` only.

## The seven lessons and the test that pins each

| # | Lesson | Where it lives | Tests that pin it |
|---|---|---|---|
| 1 | A server can answer 200 after silently cutting the prompt. Compare the prompt token count it reports with what was sent, and report a mismatch. Never swallow it. | `src/loop.ts` (truncation check) | `tests/loop.test.ts` "truncation: ..." (four tests); table and simulation tests with `truncated prompt report` |
| 2 | Sampling temperature is an explicit per model setting. Unset sends nothing, 0 sends 0. The eval measures the difference. | `src/model.ts`, `eval/engine.ts` | `tests/loop.test.ts` "temperature is explicit"; `tests/ollama_client.test.ts` "request: ..." (0 is sent as 0) |
| 3 | A tool result over a byte cap becomes head, a visible marker, tail. The full text stays retrievable through `read_result`. A stub is never the only copy. | `src/context.ts` | `tests/context.test.ts` "byte cap: ..." and "read_result: ..."; `tests/loop.test.ts` "byte cap end to end"; the stub invariant in `tests/simulation.test.ts` |
| 4 | Offer fewer tools. The list per turn is narrowable, and a tool that was not offered is refused like an unknown one. | `src/tools.ts` (`rank`), `src/loop.ts` (`toolsPerTurn`) | `tests/loop.test.ts` "narrowing: ..." and "a registered tool that is not offered this turn is rejected"; `tests/tools.test.ts` "registry rank" |
| 5 | An empty reply with `finish_reason: length` is not nudged with a longer prompt. Retry once with narrower tools, same messages. | `src/loop.ts` | `tests/loop.test.ts` "empty reply with finish_reason length: ..." (three tests) |
| 6 | Loop guards: a hard step limit, a repeated identical tool call guard, a total time budget (plus a per call timeout and retries only on transport errors, timeouts and 5xx, with exponential backoff and jitter). | `src/loop.ts`, `src/retry.ts` | `tests/loop.test.ts` "step limit", "repeat guard", "timeout", "time budget", "retry" (each guard has a negative test and a positive control); `tests/table.test.ts` |
| 7 | Structured output is validated against a schema. On failure it is re-asked once with the exact validation error. After that the run fails closed with a reason and returns no data. | `src/structured.ts` | `tests/structured.test.ts` (eight tests); the structured simulation in `tests/simulation.test.ts` |

Every transition of the run (`running`, `tool_pending`, `done`, `failed(reason)`) is written to an event log. The tests assert on that log.

## How to run

```
npm install
npm run typecheck
npm test                                  # unit, table, simulation tests
npm run mutants                           # remove one guard at a time, the suite must go red
npm run challenges                        # check every programming challenge's test cases against wrong solutions
npm run eval:scripted                     # deterministic faults, no model needed
npm run eval:ollama -- qwen3.5:4b         # a real local model: needs Ollama running and `ollama pull qwen3.5:4b` done first
npm run cost-report -- --ledger bench/results --month 2026-11 --task-depth 2   # the monthly cost report from the committed ledgers
npm run bench:table                       # the tables below, printed from the saved result files
GEMINI_API_KEY=... npm run bench:caching  # rerun a benchmark (GROQ_API_KEY for bench:trimming and bench:routing)
GEMINI_API_KEY=... npm run bench:batching -- --model gemini-3.1-flash-lite --tag mine
```

Eval flags: `--trials 10`, `--configs temp0-tools5,temp0-tools24`, `--budget-min 8` and `--resume`. Each run writes a dated JSON report under `eval/reports/`.

### What the checks are

The last full local run (Node 24.18, 2026-12-11) gave these counts. The GIF above is the earlier 2026-10-24 capture.

* `npm test`: 388 tests, all passing. That includes 66 generated table tests (11 fault types by 3 positions by 2 step limits), 20 seeded loop simulations of 50 scripted steps with random faults, 20 seeded structured output simulations of 50 requests, 30 tests of the programming challenges and 51 tests of the compliance audit and licence watch.
* `npm run mutants`: 123 mutants, 123 caught, 0 survived, 0 stale anchors. A mutant is one broken guard in a temp copy: the loop guards (step limit, repeat guard, timeouts, byte cap, truncation, schema checks), the cost work, the eval statistics, 3 in the challenge checker and 46 in the compliance audit and licence watch. An anchor that no longer matches the source exactly once fails the run. So does a red baseline.
* `npm run eval:scripted`: 160 trials with seeded faults. It checks the scoring pipeline, and its rates say nothing about any model.

## How the eval scores

A case is a prompt, the tools a correct run must call, and a check on the final answer. The runner reports pass counts with 95 percent Wilson score intervals, never a rate alone, and keeps ERROR trials (a failed server, a timeout, an empty reply) out of the denominator. Details and the paired tests: [docs/eval-scoring.md](docs/eval-scoring.md).

## Programming challenges and the test sets that grade them

`challenges/` holds four small programming challenges (merge intervals, parse a duration, an LRU cache, slugify). Each is a prompt, a reference solution, test cases, and wrong solutions that look plausible, such as a merge that forgets to sort or a cache that evicts the newest entry. Together they have 39 cases and 20 wrong solutions.

`npm run challenges` checks every challenge before it is used on a model. The reference must pass every case. Each wrong solution must be failed by the case written for it, so a test set that lets a wrong answer through is reported as a survivor, and one that fails for another reason than intended as a miss. The run exits 1 on either.

`npm run challenges -- --prompt lru_cache` prints the prompt for a model. `npm run challenges -- --answer lru_cache reply.ts` scores a solution file, such as a model's reply saved to disk, and lists the cases it fails. Three of the mutants in `npm run mutants` switch the checker's own checks off.

## Compliance audit of agent conversations

[`compliance/`](compliance) audits what an agent says to a customer against US consumer lending rules. 18 rules, each written from a named paragraph of UDAAP, ECOA / Reg B, FCRA and TILA / Reg Z (closed-end and home equity advertising), a seeded sampler, a findings store in SQLite where a fix is verified only by re-running the rule on a retest, and a report with recall and precision. On 109 labelled synthetic conversations the rules catch 72 of 82 planted violations (95% CI 79% to 93%), and the misses are wordings built to avoid them. Run `node compliance/run.ts`. A second tool, `node compliance/licences.ts`, watches state licence renewals and applications against the NMLS calendar. Sources, method and limits: [docs/compliance-audit.md](docs/compliance-audit.md).
## n8n custom node: statement extraction with Gemini

[`n8n-node/`](n8n-node) is an n8n community node in TypeScript. It reads a bank statement (PDF or scanned image) through one forced Gemini tool call, checks in code that the lines add up to the closing balance, and sends anything that fails to a review output. A workflow around it loads Postgres once per statement, records failures through an error workflow and reports with CTEs and window functions. Run in n8n 2.49.8 on made-up statements, all 315 fields of the five loaded statements matched the answer key: [run record](n8n-node/docs/live_run.txt).

## Results: qwen3.5:4b on one machine, 2026-10-24

Ollama 0.40.9, `qwen3.5:4b` (Q4_K_M), N=10 and N=30 per cell, 0 errors. With temperature unset, 14 of 180 tool-choice trials failed because a required tool call was never made, and with temperature 0 that happened in 0 of 180. Temperature 0 scored 0 of 30 on `cut-result`, so it is not better for everything. Tables and limits: [docs/ollama-results.md](docs/ollama-results.md).

## Cost ledger and token savings

`MeteredClient` wraps any model client and writes one ledger line per call: agent, task, model, and the token counts the provider reported. Cost is worked out when a report is built, from `pricing/prices.json` (list prices with a source link and the date read, 2026-11-27). `npm run cost-report` prints cost per agent and per task for a month, and a Hermes Agent job runs it monthly ([docs/hermes-cron.md](docs/hermes-cron.md)). Dollars are list price times tokens, not an invoice.

Four techniques were measured against a baseline on a fixed task set, with the same model at temperature 0, on 2026-11-27. Full tables, raw files and method: [docs/cost-and-token-savings.md](docs/cost-and-token-savings.md).

Against a baseline on a fixed task set: provider caching cut cost 8.7% to 41.7% on four of five models and none on the fifth, trimming a long log 51.3% (5 of 12 answers right against 12 of 12), a rolling summary 44.1% (10 of 12), cheap model first 96.2% (29 of 32 against 32 of 32), a classifier before that cascade 30.7% (32 of 32) and batching 12 questions 88.7% (12 of 12). The tables and baselines are in the cost doc.

Limits in plain words: the sets are small, the intervals are wide, and it was one machine on one day with free accounts. The escalation rule never fired, and two caching runs carry no accuracy figure. Each limit is explained in [the measurement limits](docs/cost-and-token-savings.md#limits-of-these-measurements).

## Desktop console: an Electron window for a session

[`desktop/`](desktop) is an Electron app that runs a scripted agent session on the real loop and puts a person in front of every tool call. The scripted model asks for `lookup` and then `calculator`, nothing runs until Approve is pressed, and the event log shows each step as it happens.

![The Agent Console waiting for approval of the calculator call, with the lookup result already in the event log](docs/agent-console.png)

*The console waiting on the second call, after `lookup` returned the retention policy.*

Run it with `cd desktop`, `npm install` and `npm start`. It has 7 session tests and 3 window tests driven by Playwright's Electron driver, passing on Windows and on Linux. The model is scripted, so the console shows the approval flow and not a model's behaviour. How it is built, the tests and the limits: [docs/desktop-console.md](docs/desktop-console.md).

## Hermes Agent: Slack, hand-offs, Sheets, ClickUp, MCP and a hardened container

[`hermes/`](hermes) runs Hermes Agent 2026.9.24 as a small team of agents. Slack and ClickUp ran in real free workspaces, on one machine, with a 9B local model. WhatsApp ran against a local stand-in, because a real account needs a phone number. Hermes' code ran unmodified. Raw runs: [`docs/test-runs/`](docs/test-runs).

* [Gateways](docs/hermes-gateways.md): the Slack gateway answered a message, a cron job posted the cost summary, and three agents handed work on.
* [Agents](docs/hermes-agents.md): the hand-off, a Sheets skill, a ClickUp skill, an MCP server.
* [Memory](docs/hermes-agents.md#memory-across-sessions): a fact told in one session, used in a fresh process. In 5 repeats the reminder named the owner 5 times and the control 0 times.
* [Hardening](docs/hermes-hardening.md): a non-root container, a mode 600 env file, a read only root, a restart after a crash.
* [respond.io](docs/respond-io.md): a Telegram bot on a trial workspace, and a customer message arrived in its inbox.

## Scope

* A small, focused harness for tool calling, loop guards, context budgeting, structured output and evals. Streaming, parallel tool calls, persistence and multi agent orchestration are the next steps.
* The token count is an estimate (`ceil(chars / 4)`), used to notice a gross mismatch with the server's report and to decide when to trim.
* The Ollama numbers come from one machine, one model, one quantization, one day, four small cases and N of 10 and 30.
* Truncation is detected and the default is to warn; `onTruncation: "fail"` fails the run closed.
* Passing a case is a string check on the final answer plus the tool trace. `eval/judge_run.ts` has a model judge grade the same answers and reports how often it agrees.
* Tested on Node 24.18 locally and on the latest Node 22 in CI (type stripping needs 22.18 or newer). The first Linux CI run found a bug Windows had hidden (an unref'd call timeout timer let a hung call end the process with no error); it is fixed and tested.
* The loop and the eval target local models through Ollama. The Gemini and chat completions clients (Groq, OpenRouter) read real usage numbers for the cost work and are checked against recorded response shapes, not by tool loops.

## Layout

```
src/model.ts       ModelClient, OllamaClient (HTTP, explicit options, AbortSignal timeout), ScriptedModel with faults
src/loop.ts        the agent loop, run state machine, event log, guards
src/retry.ts       retry with exponential backoff and jitter, transport errors, timeouts and 5xx only
src/context.ts     token estimate, byte cap stub, read_result, trimming that keeps tool call pairs
src/structured.ts  schema checked output, one re-ask, fail closed
src/tools.ts       calculator (no eval), lookup, decoys, registry with ranking and narrowing
src/gemini.ts      GeminiClient: reads cachedContentTokenCount and counts thinking tokens as output
src/openai_compat.ts  chat completions client for Groq and OpenRouter, reads cached_tokens
desktop/           Electron console: main and preload, renderer, session.ts, window tests, installer config
n8n-node/          n8n community node for statement extraction, its workflows, SQL and live run record
hermes/            Hermes skills, tools, stand-ins, an MCP server, the container
src/cost/          price table loader, usage ledger, monthly report CLI, Hermes session import
src/techniques/    prompt layout, history trimming and summary, model router, batching
pricing/prices.json  list prices with a source link for each model and the date they were read
bench/             fixed task sets, benchmark runners, result files, the table printer
skills/cost-report/  the Agent Skill that the scheduled Hermes job runs
eval/              cases, runner, intervals, paired tests, judge, JSON reports
challenges/        programming challenges with reference, cases and wrong solutions, the checker and its CLI
compliance/        rule pack, labelled sample corpus, sampler, SQLite findings store and queries, report, CLI
tests/             node:test suites, table and seeded simulation tests, mutants.mjs
```

## License

MIT, see `LICENSE`.
