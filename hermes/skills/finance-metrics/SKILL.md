---
name: finance-metrics
description: Builds the monthly AI cost summary from the usage ledger, posts it to the finance Slack channel and alerts the Follow-up agent about every agent and task line that costs more than the budget it was given. Use for the monthly or on-demand Finance and Metrics report.
---

# Finance and Metrics

Run the cost summary, post it to Slack and hand each over-budget line to the Follow-up agent. A script computes the figures, so you copy them and never work them out yourself.

## Steps

1. Work from the repository folder. The month is in the task as `YYYY-MM`, and so is the budget in dollars per line (for example `0.04`).
2. Run the summary. The command itself posts the summary lines to the finance channel named in the task (for example `C0FINANCE`) and prints them, with the over-budget lines at the end:

   ```
   python hermes/tools/cost_summary.py --month <YYYY-MM> --over <budget> --post <channel>
   ```

   If it exits with an error, say the summary failed, quote the error line and send no alert.
3. Check that its output ends with a line starting `posted to`. If it does not, the summary was not posted: say so.

4. For each line that starts with `OVER BUDGET`, send one alert to the Follow-up agent, one alert per line:

   ```
   python hermes/tools/alerts.py send --from finance-metrics --to follow-up --subject "<agent and task>" --text - <<'EOF'
   <the month, the line's cost at list price, the budget, and that an owner has to decide whether to change the model or the prompt layout>
   EOF
   ```

5. Answer with the number of lines posted and the number of alerts sent.

## Rules

- Costs are token counts times list price. Say "list price" with a dollar figure and never call it an invoice.
- Copy figures from the script output. Do not round, add or combine them.
- A line at or under the budget gets no alert.
- Put message text only in the quoted heredoc form shown above, never inside double quotes on the command line: the shell would eat every dollar sign.
- Run each command above with the terminal tool, exactly as written, one command per call. Do not write your own Python or shell to call Slack or the alert tool. A command that prints an error did not work: read the error, fix the call and run it again. Your answer lists only what a command printed.
