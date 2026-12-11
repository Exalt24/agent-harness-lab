// LIFESPAN: permanent
// Matched comparison of two eval configurations from a saved report. Trials are matched by case
// and trial number, and a pair where either side was an ERROR is dropped and counted, because an
// ERROR measured nothing about the model (the same rule the scorer applies).
import { cohenKappa, holm, mcnemarExact } from "./stats.ts";

export interface SavedTrial {
  case: string;
  config: string;
  trial: number;
  outcome: string;
}

export interface PairedResult {
  a: string;
  b: string;
  pairs: number;
  bothPass: number;
  bothFail: number;
  onlyA: number;
  onlyB: number;
  droppedErrors: number;
  p: number;
}

const key = (t: SavedTrial): string => `${t.case}#${t.trial}`;

export function pairedCompare(trials: SavedTrial[], a: string, b: string, cases?: string[]): PairedResult {
  const keep = (t: SavedTrial): boolean => !cases || cases.includes(t.case);
  const ofB = new Map(trials.filter((t) => t.config === b && keep(t)).map((t) => [key(t), t.outcome]));
  const r: PairedResult = { a, b, pairs: 0, bothPass: 0, bothFail: 0, onlyA: 0, onlyB: 0, droppedErrors: 0, p: 1 };
  for (const t of trials) {
    if (t.config !== a || !keep(t)) continue;
    const other = ofB.get(key(t));
    if (other === undefined) continue;
    if (t.outcome === "error" || other === "error") {
      r.droppedErrors++;
      continue;
    }
    r.pairs++;
    const x = t.outcome === "pass";
    const y = other === "pass";
    if (x && y) r.bothPass++;
    else if (!x && !y) r.bothFail++;
    else if (x) r.onlyA++;
    else r.onlyB++;
  }
  r.p = mcnemarExact(r.onlyA, r.onlyB);
  return r;
}

export interface Comparison extends PairedResult {
  pHolm: number;
}

// Every pair of the given configurations, with Holm adjusted p values across the whole family.
export function compareAll(trials: SavedTrial[], configs: string[], cases?: string[]): Comparison[] {
  const results: PairedResult[] = [];
  for (let i = 0; i < configs.length; i++) {
    for (let j = i + 1; j < configs.length; j++) results.push(pairedCompare(trials, configs[i]!, configs[j]!, cases));
  }
  const adjusted = holm(results.map((r) => r.p));
  return results.map((r, i) => ({ ...r, pHolm: adjusted[i] ?? 1 }));
}

// Agreement between two separate runs of the same trial grid (case, config and trial number),
// scored trials only. This is test and retest agreement of the model with itself, not accuracy.
export function runAgreement(first: SavedTrial[], second: SavedTrial[], cases?: string[]): { items: number; kappa: number | null; agreement: number | null } {
  const keyed = (t: SavedTrial): string => `${t.config}|${key(t)}`;
  const other = new Map(second.filter((t) => !cases || cases.includes(t.case)).map((t) => [keyed(t), t.outcome]));
  const x: boolean[] = [];
  const y: boolean[] = [];
  for (const t of first) {
    if (cases && !cases.includes(t.case)) continue;
    const o = other.get(keyed(t));
    if (o === undefined || o === "error" || t.outcome === "error") continue;
    x.push(t.outcome === "pass");
    y.push(o === "pass");
  }
  const same = x.filter((v, i) => v === y[i]).length;
  return { items: x.length, kappa: cohenKappa(x, y), agreement: x.length ? same / x.length : null };
}
