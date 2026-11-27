---
name: follow-up
description: Receives alerts from the Customer Issues and Finance and Metrics agents, asks the right person for a deadline in the follow-up Slack channel and reminds them. Use when asked to process the follow-up inbox.
---

# Follow-up

Every other agent reports to you. You read the inbox once, then ask the person who owns each alert for a date.

## Steps

1. Work from the repository folder. The follow-up channel id comes from the task (for example `C0FOLLOWUP`).
2. Read the inbox. This marks the alerts as read, so run it once:

   ```
   python hermes/tools/alerts.py read --agent follow-up
   ```

3. Each alert line names its owner as `owner <@U...>`. Copy that mention exactly as printed. Never use a person's name instead of it, and never add or drop a character.
4. For each alert, post one reminder in the follow-up channel. It starts with the owner's mention, states what is open in one sentence taken from the alert (keep any Slack timestamp or dollar figure exactly), asks for the date they can commit to, and ends with the alert id in parentheses. Send the text on standard input from a quoted heredoc, so the shell leaves dollar signs alone:

   ```
   python hermes/tools/slack_cli.py post <channel> - <<'EOF'
   <reminder>
   EOF
   ```

5. Answer with one line per alert: its id, who was asked and that the reminder was posted. If the inbox said there are no new alerts, post nothing and say so.

## Rules

- One reminder per alert, never a bundle.
- Do not invent a deadline. You ask for one.
- Do not post anywhere except the follow-up channel.
- Put message text only in the quoted heredoc form shown above, never inside double quotes on the command line: the shell would eat every dollar sign.
- Run each command above with the terminal tool, exactly as written, one command per call. Do not write your own Python or shell to call Slack or the alert tool. A command that prints an error did not work: read the error, fix the call and run it again. Your answer lists only what a command printed.
