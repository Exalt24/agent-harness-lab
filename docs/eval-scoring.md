# How the eval scores

A case is a prompt, the tools a correct run must call, and a check on the final answer. The runner runs N trials per case per configuration (default 10) and reports pass counts with 95 percent Wilson score intervals. A rate is never printed without its interval and counts.

* PASS and FAIL are scored. A wrong answer, a skipped required tool call, a loop on one call and a step limit are FAIL.
* ERROR is a trial that measured nothing about the model. The server failed, a call timed out, a 4xx came back, or the reply was empty. ERROR is counted apart and is never a zero. The denominator is PASS plus FAIL.
* Four configurations cross temperature with the tool list. Temperature is unset (which sends no value) or 0. The tool list is 5 tools or 24, and the extra tools are named decoys that do nothing.
* Four cases: `arithmetic`, `lookup`, `two-step` and `cut-result`. `two-step` means look something up, then calculate. In `cut-result` the answer sits in the tail of a 12 KB tool result cut to head and tail. The first three are the tool-choice cases. A correct number without the tool call is a FAIL.

## Comparing two configurations

`node eval/compare.ts <report.json>` runs an exact McNemar test on matched trials for every pair of configurations, with Holm adjusted p values, and `--agree <report>` gives Cohen's kappa between two runs. Results: [ollama-results.md](ollama-results.md).
