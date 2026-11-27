---
name: competitor-watch
description: Reads a file of competitor posts, turns each post into one content idea for our own accounts and writes the ideas as rows in a Google Sheet. Use for the Competitor Watch run, or when asked to list competitors' content ideas in the sheet.
---

# Competitor Watch

Read the posts file the task names, write one idea per post into the Google Sheet the task names and read the sheet back to confirm. You only read the file. You never open a competitor's account.

## Steps

1. Work from the repository folder. The posts file path and the sheet id come from the task. The posts file is a JSON list of objects with `competitor`, `platform` and `text`.
2. Read the file:

   ```
   python -c "import json,sys; [print(i, p['competitor'], '|', p['platform'], '|', p['text']) for i, p in enumerate(json.load(open(sys.argv[1], encoding='utf-8')), 1)]" <posts file>
   ```

3. For each post write one row. The row has five cells: the competitor, the platform, the post cut to 12 words at most, our content idea (one sentence that says what we could publish, in our own words, not a copy of their post) and the format (one of: short video, carousel, thread, photo, giveaway). Cells never contain a comma:

   ```
   python hermes/tools/sheets_cli.py add-row <sheet id> "Sheet1!A1:E1" "<competitor>" "<platform>" "<post cut to 12 words>" "<our idea>" "<format>"
   ```

4. Read the sheet back and compare the row count with the number of posts:

   ```
   python hermes/tools/sheets_cli.py read <sheet id> "Sheet1!A1:E50"
   ```

5. Answer with the number of posts read, the number of rows the sheet holds and the sheet id.

## Rules

- One row per post, in file order. Never skip a post and never add a row that has no post.
- The idea is ours. Do not paste the competitor's wording.
- Do not claim a row was written until the read back shows it.
- Run each command above with the terminal tool, exactly as written and starting with `python`, one command per call. Do not write your own Python or shell to do the same work. A command that prints an error did not work: read the error, fix the call and run it again. Your answer lists only what a command printed.
