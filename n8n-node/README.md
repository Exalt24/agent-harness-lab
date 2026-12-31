# Statement extract: an n8n custom node on Gemini

An n8n community node that reads a bank statement (PDF, or a scanned image) through one forced Gemini tool call, then checks the figures in code before anything is written to Postgres.

## What happens to a file

1. A webhook receives the upload.
2. **Statement Extract** sends the file to Gemini and takes the answer only through the `record_statement` tool.
3. Code checks the record: dates, a four digit account tail, every line inside the period, and opening balance plus every line equal to the closing balance, compared in whole cents.
4. A record that passes goes to the first output. A JavaScript Code node tidies payee names, and one SQL statement loads the statement and its lines. The same statement sent twice loads once.
5. A record that fails, or a file that cannot be read, goes to the second output and into a review queue with the reason. Nothing is dropped.
6. A failure anywhere else runs a separate error workflow that records the node and the message.

Rate limits and server errors are retried with a growing wait (or the wait the server asks for), a refused key is not retried, and the key lives in an encrypted n8n credential and travels in a header.

[`sql/report.sql`](sql/report.sql) is the question list a fraud or operations team asks first, written with CTEs and window functions: running balance, a charge repeated within three days, and debits far above the account's median.

## Measured run

[`docs/live_run.txt`](docs/live_run.txt), from `scripts/run_live.py`: n8n 2.49.8, Postgres 17 and `gemini-2.5-flash`, on made-up statements drawn by `scripts/make_samples.py`, two of them as tilted low resolution scans.

- All 315 fields of the five loaded statements matched the answer key.
- The statement with an edited closing balance was held for review, off by 250.00.
- The two statements sent a second time added no rows.
- With the transactions table missing, the error workflow recorded the failing node and the database message.

These are clean generated documents, so the figure says the pipeline carries values through correctly, not how it reads a phone photo of a crumpled page.

## Run it

```
npm ci && npm test          # builds the node and runs its tests, no network and no key
python scripts/run_live.py  # needs Docker, PyMuPDF and GEMINI_API_KEY; removes what it starts
```

To use it in your own n8n, build it and point `N8N_CUSTOM_EXTENSIONS` at `dist/`.
