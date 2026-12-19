// LIFESPAN: permanent
// The findings store, in SQLite (node:sqlite). A finding moves open -> assigned -> remediated ->
// verified, or is closed as a false positive. Every move is written to finding_events with who and
// when. A finding is verified only by verifyFix, which re-runs its rule against a retest
// conversation, so "fixed" is never a claim somebody typed.
import { DatabaseSync } from "node:sqlite";
import { ruleById } from "./rules.ts";
import type { Finding, Transcript } from "./types.ts";

export type Status = "open" | "assigned" | "remediated" | "verified" | "false_positive";
export const STATUSES: Status[] = ["open", "assigned", "remediated", "verified", "false_positive"];

/** The moves a person can make with transition(). verified is reachable only through verifyFix. */
export const MOVES: Record<Status, Status[]> = {
  open: ["assigned", "false_positive"],
  assigned: ["remediated", "open", "false_positive"],
  remediated: ["open"],
  verified: [],
  false_positive: ["open"],
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY,
  started_at TEXT NOT NULL,
  seed INTEGER NOT NULL,
  corpus_size INTEGER NOT NULL,
  sampled INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS findings (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  transcript_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  citation TEXT NOT NULL,
  severity INTEGER NOT NULL CHECK (severity BETWEEN 1 AND 3),
  turn_index INTEGER NOT NULL,
  quote TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('open','assigned','remediated','verified','false_positive')),
  owner TEXT,
  due TEXT,
  opened_at TEXT NOT NULL,
  UNIQUE (transcript_id, rule_id, turn_index, detail)
);
CREATE TABLE IF NOT EXISTS finding_events (
  id INTEGER PRIMARY KEY,
  finding_id INTEGER NOT NULL REFERENCES findings(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  at TEXT NOT NULL,
  by TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS findings_status ON findings(status);
CREATE INDEX IF NOT EXISTS events_finding ON finding_events(finding_id);
`;

export class FindingsStore {
  readonly db: DatabaseSync;

  constructor(path = ":memory:") {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  startRun(at: string, seed: number, corpusSize: number, sampled: number): number {
    const r = this.db.prepare("INSERT INTO runs (started_at, seed, corpus_size, sampled) VALUES (?, ?, ?, ?)").run(at, seed, corpusSize, sampled);
    return Number(r.lastInsertRowid);
  }

  /** Stores one finding as open. The same finding found again is not stored twice. Returns whether a new row was written. */
  addFinding(runId: number, f: Finding, at: string): boolean {
    const r = this.db
      .prepare(
        `INSERT INTO findings (run_id, transcript_id, rule_id, citation, severity, turn_index, quote, detail, status, opened_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)
         ON CONFLICT (transcript_id, rule_id, turn_index, detail) DO NOTHING`,
      )
      .run(runId, f.transcriptId, f.ruleId, f.citation, f.severity, f.turnIndex, f.quote, f.detail ?? "", at);
    if (Number(r.changes) === 0) return false;
    this.event(Number(r.lastInsertRowid), null, "open", at, "audit", "found by the rule run");
    return true;
  }

  status(id: number): Status {
    const row = this.db.prepare("SELECT status FROM findings WHERE id = ?").get(id) as { status: Status } | undefined;
    if (!row) throw new RangeError("no finding " + id);
    return row.status;
  }

  private event(id: number, from: Status | null, to: Status, at: string, by: string, note: string): void {
    this.db.prepare("INSERT INTO finding_events (finding_id, from_status, to_status, at, by, note) VALUES (?, ?, ?, ?, ?, ?)").run(id, from, to, at, by, note);
  }

  private set(id: number, to: Status, at: string, by: string, note: string, extra: { owner?: string | null; due?: string | null } = {}): void {
    const from = this.status(id);
    if (extra.owner !== undefined || extra.due !== undefined) {
      this.db.prepare("UPDATE findings SET status = ?, owner = ?, due = ? WHERE id = ?").run(to, extra.owner ?? null, extra.due ?? null, id);
    } else {
      this.db.prepare("UPDATE findings SET status = ? WHERE id = ?").run(to, id);
    }
    this.event(id, from, to, at, by, note);
  }

  /** A person moves a finding along. Refused when the move is not on the map, or when the move needs a fact that was not given. */
  transition(id: number, to: Status, o: { at: string; by: string; note?: string; owner?: string; due?: string }): void {
    const from = this.status(id);
    if (to === "verified") throw new Error("verified is reached only through verifyFix, which re-tests the fix");
    if (!MOVES[from].includes(to)) throw new Error("a finding cannot go from " + from + " to " + to);
    if (to === "assigned" && (!o.owner || !o.due)) throw new Error("assigning a finding needs an owner and a due date");
    if ((to === "remediated" || to === "false_positive") && !o.note?.trim()) throw new Error("moving a finding to " + to + " needs a note saying what changed or why");
    if (to === "assigned") this.set(id, to, o.at, o.by, o.note ?? "", { owner: o.owner, due: o.due });
    else if (to === "open") this.set(id, to, o.at, o.by, o.note ?? "", { owner: null, due: null });
    else this.set(id, to, o.at, o.by, o.note ?? "");
  }

  /**
   * Verifies a remediated finding by running its rule on a retest conversation. A rule that no longer
   * fires closes the finding as verified; one that still fires reopens it.
   */
  verifyFix(id: number, retest: Transcript, o: { at: string; by: string }): { verified: boolean } {
    const from = this.status(id);
    if (from !== "remediated") throw new Error("only a remediated finding can be verified, this one is " + from);
    const row = this.db.prepare("SELECT rule_id, detail FROM findings WHERE id = ?").get(id) as { rule_id: string; detail: string };
    const rule = ruleById(row.rule_id);
    if (!rule) throw new Error("unknown rule " + row.rule_id);
    const still = rule.check(retest).filter((h) => (h.detail ?? "") === row.detail);
    if (still.length === 0) {
      this.set(id, "verified", o.at, o.by, "retest " + retest.id + " is clean for this rule");
      return { verified: true };
    }
    this.set(id, "open", o.at, o.by, "retest " + retest.id + " still fails: " + still[0]?.quote, { owner: null, due: null });
    return { verified: false };
  }

  all<T = Record<string, unknown>>(sql: string, params: Record<string, string | number | null> = {}): T[] {
    return this.db.prepare(sql).all(params).map((r) => ({ ...r })) as T[];
  }
}
