# Results: qwen3.5:4b on one machine, 2026-10-24

Ollama 0.40.9 on Windows, model `qwen3.5:4b` (4.2B parameters, Q4_K_M), `num_ctx` 8192, thinking off, `stream: false`. "Unset" means no temperature was sent, so the model's own default applied. 0 errors in either run, 0 suspected truncations. Reports: `eval/reports/sample-2026-10-24-ollama-qwen3.5-4b-n10.json` (N=10 per cell, 160 trials) and `eval/reports/sample-2026-10-24-ollama-qwen3.5-4b-n30.json` (N=30 per cell, 480 trials). Every trial and the first 160 characters of its answer are in the files.

Tool-choice cases pooled (arithmetic, lookup, two-step), pass rate with 95% interval:

| Configuration | N=10 per cell (30 trials) | N=30 per cell (90 trials) |
|---|---|---|
| temperature unset, 5 tools | 29/30 = 97% (83% to 99%) | 83/90 = 92% (85% to 96%) |
| temperature 0, 5 tools | 30/30 = 100% (89% to 100%) | 90/90 = 100% (96% to 100%) |
| temperature unset, 24 tools | 25/30 = 83% (66% to 93%) | 78/90 = 87% (78% to 92%) |
| temperature 0, 24 tools | 30/30 = 100% (89% to 100%) | 90/90 = 100% (96% to 100%) |

Per case at N=30 per cell:

| Case | unset, 5 tools | 0, 5 tools | unset, 24 tools | 0, 24 tools |
|---|---|---|---|---|
| arithmetic | 30/30 (89% to 100%) | 30/30 (89% to 100%) | 30/30 (89% to 100%) | 30/30 (89% to 100%) |
| lookup | 30/30 (89% to 100%) | 30/30 (89% to 100%) | 27/30 (74% to 97%) | 30/30 (89% to 100%) |
| two-step | 23/30 (59% to 88%) | 30/30 (89% to 100%) | 21/30 (52% to 83%) | 30/30 (89% to 100%) |
| cut-result | 14/30 (30% to 64%) | 0/30 (0% to 11%) | 10/30 (19% to 51%) | 0/30 (0% to 11%) |

What the numbers say, and what they do not:

* **Temperature (lesson 2) reproduced for tool choice, in part.** With temperature unset, 14 of 180 tool-choice trials failed because a required tool call was never made. That was 4 with 5 tools and 10 with 24. With temperature 0 that happened in 0 of 180. At N=30 the pooled intervals for unset against 0 do not overlap with 24 tools (87% against 100%). They do overlap with 5 tools (92% against 100%). At N=10 every one of those comparisons overlaps, so the first run alone could not have shown it.
* **Fewer tools (lesson 4) did not reproduce on this model.** At temperature 0 the model got every tool-choice trial right with 5 tools and with 24. With temperature unset, 5 tools against 24 gave 92% against 87% with overlapping intervals. The dropped tool call counts (4 against 10) point the expected way. This run cannot separate them.
* **Temperature 0 is not better for everything.** On `cut-result` it scored 0 of 30 in both tool lists. The answer was identical every time within a list (`7` with 5 tools, `81` with 24 tools, where the last line says `17`). Greedy decoding turned a coin flip into a certain miss. I did not dig into why the model misreads that line. Treat it as an observed behaviour, not an explanation. The harness did its part. The marker is visible, the tail with the answer is intact and the full text is retrievable. The model called `read_result` in 1 of the 120 `cut-result` trials, because it believed it already had the answer.
* The N=10 and N=30 runs are independent. The same cell moves between them (`two-step`, temperature unset, 5 tools: 9 of 10, then 23 of 30). That spread is why a rate comes with an interval.

## Comparing two configurations

`node eval/compare.ts <report.json> --cases arithmetic,lookup,two-step` compares every pair of configurations. Trials are matched by case and trial number, a pair where either side was an ERROR is dropped and counted, and each pair gets an exact McNemar test on the pairs where only one side passed. Because six pairs are looked at together, the last column is Holm adjusted. Reading the smallest raw p value out of six is how a chance difference gets reported as a finding. The matching is by position in the run, not a shared random seed, so the test is a fair coin check on the split of disagreements and no more.

On the N=30 report from 2026-10-24 (matched pairs: 90 per comparison, tool-choice cases only), run 2026-12-11:

| A vs B | only A passed | only B passed | p | p, Holm |
|---|---|---|---|---|
| temp unset, 5 tools vs temp 0, 5 tools | 0 | 7 | 0.016 | 0.063 |
| temp unset, 5 tools vs temp unset, 24 tools | 9 | 4 | 0.27 | 0.53 |
| temp unset, 5 tools vs temp 0, 24 tools | 0 | 7 | 0.016 | 0.063 |
| temp 0, 5 tools vs temp unset, 24 tools | 12 | 0 | 0.0005 | 0.0029 |
| temp 0, 5 tools vs temp 0, 24 tools | 0 | 0 | 1.0 | 1.0 |
| temp unset, 24 tools vs temp 0, 24 tools | 0 | 12 | 0.0005 | 0.0029 |

What survives the adjustment: with 24 tools on offer, setting temperature 0 beats leaving it unset (12 pairs one way, none the other). The 5 tool pair is 7 to 0 and does not survive Holm (0.063), so it stays a lead and not a finding. Offering 5 tools instead of 24 at temperature 0 produced no disagreement at all.

`--agree <other report>` gives Cohen's kappa between two runs of the same grid. The N=10 and N=30 reports agree on 90 percent of 120 matched trials and kappa is -0.05, because almost every trial passes: when one outcome dominates, kappa sits near zero even for a model that answers the same way each time, so the raw agreement is the number to read there.


## A model judge against the rule check

`GROQ_API_KEY=... node eval/judge_run.ts <report.json> --model openai/gpt-oss-120b` has a hosted model read every saved final answer that has a rule verdict (466 of the 480 trials in the N=30 report, 126 distinct answer texts, 251 calls with retries) and compares its PASS or FAIL with the regex check on the figure. The run is saved in `docs/test-runs/2026-12-11-judge-vs-rule.json`. The judge sees the question, the reference figure and the answer, never the rule's verdict, and a reply whose first word is not PASS or FAIL is counted as unparsed (0 here), never guessed.

They agreed on 99.6 percent of the trials, Cohen's kappa 0.99. The 2 disagreements are both `two-step` trials with temperature unset and 5 tools where the rule passed and the judge failed: one answer reads "The standard plan allows 840 requests per day" and the other "1,260 requests per day (840 + additional)". The question asks for the daily figure times 7, so the judge is right and the regex, which only looks for 840 as a whole number, is too loose. The judge never passed an answer the rule failed. Limits: one judge model, one run, answers from one small local model, and the judge is itself a model, so a kappa this high shows the two checks agree here and not that both are right in general.
