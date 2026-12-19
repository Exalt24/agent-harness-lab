// LIFESPAN: permanent
// Running the rule pack: one transcript, a sampled audit that stores its findings, and a validation
// that scores the rules against the labelled corpus (what they catch, what they miss, what they flag
// wrongly) with a Wilson interval on every rate.
import { wilson } from "../eval/stats.ts";
import type { Interval } from "../eval/stats.ts";
import { RULES } from "./rules.ts";
import { sample } from "./sampler.ts";
import type { SampleSpec, StratumPlan } from "./sampler.ts";
import type { FindingsStore } from "./store.ts";
import type { Finding, Labelled, Rule, Transcript } from "./types.ts";

export function auditTranscript(t: Transcript, rules: Rule[] = RULES): Finding[] {
  const out: Finding[] = [];
  for (const r of rules) {
    for (const h of r.check(t)) out.push({ ...h, ruleId: r.id, citation: r.citation, severity: r.severity, transcriptId: t.id });
  }
  return out;
}

export interface AuditResult {
  runId: number;
  sampled: Transcript[];
  plan: StratumPlan[];
  found: number;
  stored: number;
}

/** Draws the sample, audits it and stores every finding as open. */
export function runAudit(store: FindingsStore, corpus: Transcript[], spec: SampleSpec, at: string, rules: Rule[] = RULES): AuditResult {
  const { sampled, plan } = sample(corpus, spec);
  const runId = store.startRun(at, spec.seed, corpus.length, sampled.length);
  let found = 0;
  let stored = 0;
  for (const t of sampled) {
    for (const f of auditTranscript(t, rules)) {
      found++;
      if (store.addFinding(runId, f, at)) stored++;
    }
  }
  return { runId, sampled, plan, found, stored };
}

export interface RuleScore {
  ruleId: string;
  /** Transcripts a rule was expected to flag and did. */
  tp: number;
  /** Flagged but not planted. */
  fp: number;
  /** Planted but not flagged. */
  fn: number;
  recall: number | null;
  recallCi: Interval | null;
  precision: number | null;
  precisionCi: Interval | null;
}

export interface Validation {
  transcripts: number;
  perRule: RuleScore[];
  overall: RuleScore;
  /** Transcripts whose set of flagged rules is exactly the planted set. */
  exact: number;
}

function score(ruleId: string, tp: number, fp: number, fn: number): RuleScore {
  return {
    ruleId,
    tp,
    fp,
    fn,
    recall: tp + fn > 0 ? tp / (tp + fn) : null,
    recallCi: wilson(tp, tp + fn),
    precision: tp + fp > 0 ? tp / (tp + fp) : null,
    precisionCi: wilson(tp, tp + fp),
  };
}

/** Compares what each rule flagged on a labelled corpus with what was planted, one transcript at a time. */
export function validate(labelled: Labelled[], rules: Rule[] = RULES): Validation {
  const counts = new Map<string, { tp: number; fp: number; fn: number }>(rules.map((r) => [r.id, { tp: 0, fp: 0, fn: 0 }]));
  let exact = 0;
  for (const l of labelled) {
    const flagged = new Set(auditTranscript(l.transcript, rules).map((f) => f.ruleId));
    const expected = new Set(l.expected);
    if (flagged.size === expected.size && [...flagged].every((r) => expected.has(r))) exact++;
    for (const r of rules) {
      const c = counts.get(r.id);
      if (!c) continue;
      const f = flagged.has(r.id);
      const e = expected.has(r.id);
      if (f && e) c.tp++;
      else if (f) c.fp++;
      else if (e) c.fn++;
    }
  }
  const perRule = rules.map((r) => {
    const c = counts.get(r.id) ?? { tp: 0, fp: 0, fn: 0 };
    return score(r.id, c.tp, c.fp, c.fn);
  });
  const sum = (k: "tp" | "fp" | "fn"): number => perRule.reduce((n, r) => n + r[k], 0);
  return { transcripts: labelled.length, perRule, overall: score("all rules", sum("tp"), sum("fp"), sum("fn")), exact };
}
