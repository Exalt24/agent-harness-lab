---
name: cost-report
description: Builds the monthly AI cost report from the usage ledger (cost per agent and per task, cached share, calls, models), saves it as a Markdown file and answers with a short summary. Use for the scheduled monthly cost report, or when asked what the agents cost this month, which agent or task spends the most, or how much caching saved.
---

# Monthly cost report

The usage ledger holds one line per model call: agent, task, model, prompt tokens, cached tokens and output tokens, as the provider reported them. The report command prices those tokens from `pricing/prices.json` (published list prices with a source link and the date they were read) and groups them. Every number you state must be copied from the command's output.

## Steps

1. Work from the repository folder. The month is the current calendar month in UTC as `YYYY-MM`, unless the task names another one.
2. Run the report. The ledger path defaults to `bench/results`, a folder of `.jsonl` ledger files that the command reads together:

   ```
   node src/cost/cli.ts report --ledger bench/results --month <YYYY-MM> --task-depth 2 --format md --strict
   ```

3. Read the exit code.
   - `0`: the report is complete.
   - `2`: at least one model has no price in the table. The report prints an `UNPRICED` line. Keep that line in what you write and say that the total leaves those calls out. Never guess a price.
   - Anything else, or no output: say that the report failed, quote the error line and stop. Do not write a file from an earlier run.
4. Save the command's output unchanged to `reports/cost-<YYYY-MM>.md`.
5. Answer with at most eight short lines:
   - the month and the total cost in dollars, with the number of calls
   - the three most expensive agent and task lines, each with its cost
   - the share of prompt tokens that were served from cache (cached tokens divided by prompt tokens, from the total row)
   - the `UNPRICED` line, if there was one
   - the path of the saved file

## Rules

- Costs are token counts times list price. Say "list price" when you give a dollar figure, and never call it an invoice.
- Do not round a figure up or down beyond what the report prints. Do not add numbers that are not in the report.
- If the month holds no calls, say that and save nothing.
- Do not send the report anywhere except the delivery target the scheduled job was given.
