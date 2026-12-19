// LIFESPAN: permanent
// Runs the audit end to end on the synthetic corpus:
//   node compliance/run.ts [--seed 7] [--quota 12] [--denied 12] [--db file.db] [--out report.md] [--today 2026-12-19]
// Draws the sample, audits it, stores the findings and writes the report. With --db the findings
// stay in a file you can open with any SQLite client and query with the SQL in queries.ts.
import { writeFileSync } from "node:fs";
import { runAudit, validate } from "./audit.ts";
import { buildCorpus, CORPUS_ID } from "./corpus.ts";
import { renderReport } from "./report.ts";
import { FindingsStore } from "./store.ts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
}

const seed = Number(arg("seed", "7"));
const quota = Number(arg("quota", "12"));
// A denial carries a notice the regulation dictates, so a run can audit more of them than approvals.
const denied = Number(arg("denied", String(quota)));
const today = arg("today", new Date().toISOString().slice(0, 10));
const labelled = buildCorpus();
const store = new FindingsStore(arg("db", ":memory:"));
const audit = runAudit(store, labelled.map((l) => l.transcript), { seed, defaultQuota: quota, quota: { "chat:denied": denied, "email:denied": denied } }, today);
const report = renderReport(store, audit, validate(labelled), { today, corpusId: CORPUS_ID, agingDays: 14 });
const out = arg("out", "");
if (out) writeFileSync(out, report);
else process.stdout.write(report);
store.close();
