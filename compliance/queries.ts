// LIFESPAN: permanent
// The SQL behind the findings dashboard. Each query is plain SQL over the store, run with named
// parameters, so the same text can be pasted into any SQLite client and checked by hand.
import type { FindingsStore } from "./store.ts";

export const OPEN_STATUSES = "'open','assigned','remediated'";

export const SQL = {
  /** Findings still unresolved, by severity, worst first. */
  openBySeverity: `SELECT severity, COUNT(*) AS n FROM findings
    WHERE status IN (${OPEN_STATUSES}) GROUP BY severity ORDER BY severity DESC`,

  /** Every finding by rule: how many, and in how many different conversations. */
  byRule: `SELECT rule_id, COUNT(*) AS n, COUNT(DISTINCT transcript_id) AS transcripts FROM findings
    GROUP BY rule_id ORDER BY n DESC, rule_id`,

  /** Findings per status. */
  byStatus: `SELECT status, COUNT(*) AS n FROM findings GROUP BY status ORDER BY status`,

  /** Findings still open or assigned for longer than :limit days as of :today. */
  // COPY-OK: SQL text, not screen copy
  aging: `SELECT id, rule_id, severity, status, CAST(julianday(:today) - julianday(opened_at) AS INTEGER) AS age_days FROM findings
    WHERE status IN ('open','assigned') AND julianday(:today) - julianday(opened_at) > :limit
    ORDER BY age_days DESC, id`,

  /** Fixes that came back: a remediated finding the retest reopened. */
  reopened: `SELECT f.id, f.rule_id, COUNT(*) AS reopens FROM finding_events e JOIN findings f ON f.id = e.finding_id
    WHERE e.from_status = 'remediated' AND e.to_status = 'open' GROUP BY f.id, f.rule_id ORDER BY reopens DESC, f.id`,

  /** Days from found to verified, for the findings that got there. */
  // COPY-OK: SQL text, not screen copy
  daysToVerify: `SELECT f.id, f.rule_id, CAST(julianday(v.at) - julianday(f.opened_at) AS INTEGER) AS days FROM findings f
    JOIN finding_events v ON v.finding_id = f.id AND v.to_status = 'verified' WHERE f.status = 'verified' ORDER BY days DESC, f.id`,

  /** Findings per 100 audited conversations, by rule, for one run. */
  ratePer100: `SELECT f.rule_id, COUNT(*) AS n, ROUND(100.0 * COUNT(*) / r.sampled, 1) AS per_100 FROM findings f JOIN runs r ON r.id = f.run_id
    WHERE f.run_id = :run GROUP BY f.rule_id, r.sampled ORDER BY per_100 DESC, f.rule_id`,
} as const;

export type QueryName = keyof typeof SQL;

export function query<T = Record<string, unknown>>(store: FindingsStore, name: QueryName, params: Record<string, string | number | null> = {}): T[] {
  // node:sqlite rejects a named parameter the statement does not use, so only the ones in the text are passed.
  const used: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(params)) if (SQL[name].includes(":" + k)) used[k] = v;
  return store.all<T>(SQL[name], used);
}
