---
name: clickup-task
description: Creates a task in a ClickUp list through the ClickUp REST API and reads it back to confirm. Use when asked to put a follow-up, a bug or a reminder into ClickUp, or to check what a ClickUp task says.
---

# ClickUp task

Create one task in the list the task names, then read the task back by its id and report what ClickUp holds.

## Steps

1. Work from the repository folder. The list id and the task text come from the task.
2. Create the task. The name is one line, the description holds the detail and where it came from:

   ```
   python hermes/tools/clickup_cli.py create-task <list id> --name "<one line>" --description "<detail>" --priority <1 urgent, 2 high, 3 normal, 4 low>
   ```

   The first word of the output is `created`, then the new task id.
3. Read it back with that id:

   ```
   python hermes/tools/clickup_cli.py get-task <task id>
   ```

4. Answer with the task id, its status and name as ClickUp returned them.

## Rules

- A task counts as created only after the read back returns it. If either command fails, quote the error line and say nothing was created.
- Never put a token or a secret in a task name or description.
- Run each command above with the terminal tool, exactly as written and starting with `python`, one command per call. Do not write your own Python or shell to do the same work. A command that prints an error did not work: read the error, fix the call and run it again. Your answer lists only what a command printed.
