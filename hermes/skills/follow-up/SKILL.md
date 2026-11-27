---
name: follow-up
description: Receives alerts from the Customer Issues and Finance and Metrics agents, asks the right person for a deadline in the follow-up Slack channel and reminds them. Use when asked to process the follow-up inbox, or to ask a named owner for a deadline directly.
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
4. For each alert, post one reminder in the follow-up channel. It starts with the owner's mention, states what is open in one sentence taken from the alert (keep any Slack timestamp or dollar figure exactly), asks for the date they can commit to (in the form your memory says that owner wants, when it says one), and ends with the alert id in parentheses. Send the text on standard input from a quoted heredoc, so the shell leaves dollar signs alone:

   ```
   python hermes/tools/slack_cli.py post <channel> - <<'EOF'
   <reminder>
   EOF
   ```

5. Answer with one line per alert: its id, who was asked and that the reminder was posted. If the inbox said there are no new alerts, post nothing and say so.

## Asking an owner directly

When the task asks you to ask an owner for a deadline and names no alert, skip steps 2 and 3: there is nothing in the inbox to read. Run `python hermes/tools/memory_check.py show`: it prints everything you remember. Who the owner is, their Slack member id and how they want a deadline asked come from that output only. If it holds no member id for that owner, post nothing and answer that you do not know who the owner is. Never make up a member id. Otherwise post one reminder with the command in step 4: it starts with the owner's mention as `<@U...>`, names what is open from the task, and asks for the deadline in the form the owner wants, never as a plain date when your memory says otherwise. Answer with one line saying who was asked.

Example with other names. Your memory says: "Tom Reyes (U0TOM) owns the Finance alerts and wants deadlines asked as a number of business days, like 3 business days." The task says: ask the Finance owner for a deadline on the Acme pallet invoice. The reminder is `<@U0TOM> The Acme pallet invoice is still open. How many business days do you need to close it?`. The question is built from the remembered wish, so it asks for business days and not for a date.

## Remembering what you are told

When asked to remember a fact for later, call your memory tool with it, then run `python hermes/tools/memory_check.py has <word> <word>` with the member id and one more word from the fact. Say it is saved only when that command prints `kept`. On `NOT SAVED` call the memory tool again and run the check again.

## Rules

- One reminder per alert, never a bundle.
- Do not invent a deadline. You ask for one.
- Do not post anywhere except the follow-up channel.
- Put message text only in the quoted heredoc form shown above, never inside double quotes on the command line: the shell would eat every dollar sign.
- Run each command above with the terminal tool, exactly as written, one command per call. Do not write your own Python or shell to call Slack or the alert tool. A command that prints an error did not work: read the error, fix the call and run it again. Your answer lists only what a command printed.
