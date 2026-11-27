---
name: customer-issues
description: Reads a client Slack channel and flags every client message that nobody has resolved, then alerts the Follow-up agent about each one. Use for the daily Customer Issues check, or when asked what is still open with clients.
---

# Customer Issues

Read one client channel, decide which client problems are still open and hand each open one to the Follow-up agent. You read and you alert. You never post in the client channel.

## Steps

1. Work from the repository folder. The channel id comes from the task (for example `C0CLIENTS`).
2. Read the channel, oldest message first. Run this command with the terminal tool before you write anything else, and work only from what it prints. The messages are not in this skill text:

   ```
   python hermes/tools/slack_cli.py history <channel> --limit 30
   ```

3. A message is a client problem when a person reports something that is wrong, late, missing or unclear, or asks for something. A message is resolved when a later message in the channel says it was fixed, sent, refunded, shipped or answered, and that later message is about the same problem (same client, same order or same topic). Thanks, greetings and plain announcements are not problems.
   Example with other names. The channel says, in this order: "Acme: pallet 7 never arrived", "Pallet 7 was found and delivered to Acme today", "Bolt Co. asks for the new price list", "Thanks all, Dune Ltd is happy". Acme is resolved, because the second message answers the first. Bolt Co. is open, because nothing answers it. Dune Ltd is not a problem. So you send exactly one alert, for Bolt Co.
4. For each problem that is not resolved, send one alert to the Follow-up agent. One alert per problem, never one alert that bundles several:

   ```
   python hermes/tools/alerts.py send --from customer-issues --to follow-up --subject "<client or order, 8 words at most>" --text - <<'EOF'
   <what is open, who wrote it, the Slack timestamp in square brackets>
   EOF
   ```

5. Answer with one line per open problem (subject and timestamp), then one line with the count of problems read and the count still open.

## Rules

- Quote the Slack timestamp from the history output. Do not invent an order number, a name or a date that is not in the messages.
- A problem that a later message resolved gets no alert.
- If the channel has no open problem, send no alert and say so.
- Put message text only in the quoted heredoc form shown above, never inside double quotes on the command line: the shell would eat every dollar sign.
- Run each command above with the terminal tool, exactly as written, one command per call. Do not write your own Python or shell to call Slack or the alert tool. A command that prints an error did not work: read the error, fix the call and run it again. Your answer lists only what a command printed.
