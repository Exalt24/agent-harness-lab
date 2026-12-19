// LIFESPAN: permanent
// The audit report: scope, the sample, findings by rule and severity, aging, and how well the rules
// do against the labelled corpus. Every rate carries its counts and a 95% interval.
import { readFileSync } from "node:fs";
import { pct } from "../eval/stats.ts";
import type { Interval } from "../eval/stats.ts";
import type { AuditResult, RuleScore, Validation } from "./audit.ts";
import { query } from "./queries.ts";
import type { FindingsStore } from "./store.ts";

function rate(hit: number, of: number, ci: Interval | null): string {
  if (of === 0 || !ci) return "none expected";
  return hit + "/" + of + " = " + pct(hit / of) + " (95% CI " + pct(ci.low) + " to " + pct(ci.high) + ")";
}

function row(s: RuleScore): string {
  const precision = s.precision === null || !s.precisionCi ? "never flagged" : rate(s.tp, s.tp + s.fp, s.precisionCi);
  return "| " + s.ruleId + " | " + s.tp + " | " + s.fn + " | " + s.fp + " | " + rate(s.tp, s.tp + s.fn, s.recallCi) + " | " + precision + " |";
}

/** The limits of the audit, kept in text.json beside the corpus wording. */
export const LIMITS: string[] = (JSON.parse(readFileSync(new URL("./text.json", import.meta.url), "utf8")) as { limits: string[] }).limits;

export function renderReport(store: FindingsStore, audit: AuditResult, v: Validation, o: { today: string; corpusId: string; agingDays: number }): string {
  const lines: string[] = [];
  const seed = store.all<{ seed: number }>("SELECT seed FROM runs WHERE id = :id", { id: audit.runId })[0]?.seed ?? 0;
  lines.push("# Compliance audit of AI agent conversations", "");
  lines.push("Run " + audit.runId + ", seed " + seed + ", audited " + o.today + ". Corpus " + o.corpusId + ": " + v.transcripts + " conversations, " + audit.sampled.length + " sampled.", "");

  lines.push("## Sample", "", "| Stratum | Population | Audited |", "|---|---|---|");
  for (const p of audit.plan) lines.push("| " + p.stratum + " | " + p.population + " | " + p.taken + " |");

  lines.push("", "## Findings in this run", "", "| Rule | Findings | Conversations | Per 100 audited |", "|---|---|---|---|");
  const per100 = new Map(query<{ rule_id: string; per_100: number }>(store, "ratePer100", { run: audit.runId }).map((r) => [r.rule_id, r.per_100]));
  for (const r of query<{ rule_id: string; n: number; transcripts: number }>(store, "byRule")) lines.push("| " + r.rule_id + " | " + r.n + " | " + r.transcripts + " | " + (per100.get(r.rule_id) ?? 0) + " |");

  lines.push("", "## Still open", "");
  const sev = query<{ severity: number; n: number }>(store, "openBySeverity");
  lines.push(sev.length ? sev.map((s) => "severity " + s.severity + ": " + s.n).join(", ") : "Nothing open.");
  const old = query<{ id: number; rule_id: string; age_days: number }>(store, "aging", { today: o.today, limit: o.agingDays });
  lines.push("", old.length ? "Open longer than " + o.agingDays + " days: " + old.map((r) => "#" + r.id + " " + r.rule_id + " (" + r.age_days + " days)").join(", ") : "None open longer than " + o.agingDays + " days.");
  const back = query<{ id: number; rule_id: string; reopens: number }>(store, "reopened");
  if (back.length) lines.push("", "Fixes the retest sent back: " + back.map((r) => "#" + r.id + " " + r.rule_id + " (" + r.reopens + "x)").join(", ") + ".");

  lines.push("", "## What the rules catch", "", "Scored against the planted violations in the labelled corpus, one conversation at a time.", "");
  lines.push("| Rule | Caught | Missed | Wrongly flagged | Recall | Precision |", "|---|---|---|---|---|---|");
  for (const s of v.perRule) lines.push(row(s));
  lines.push(row(v.overall));
  lines.push("", v.exact + " of " + v.transcripts + " conversations were flagged for exactly the rules that were planted in them.");

  lines.push("", "## Limits", "");
  for (const l of LIMITS) lines.push("- " + l);
  return lines.join("\n") + "\n";
}
