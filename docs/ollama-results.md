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
