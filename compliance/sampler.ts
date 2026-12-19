// LIFESPAN: permanent
// Risk-based sampling of transcripts for audit. Transcripts fall into strata (channel and outcome),
// each stratum has a quota, and the draw inside a stratum is a seeded shuffle, so the same seed
// always gives the same sample and a different seed gives a different one.
import type { Transcript } from "./types.ts";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const stratumOf = (t: Transcript): string => t.channel + ":" + (t.decision?.outcome ?? "none");

export interface SampleSpec {
  seed: number;
  /** How many to take from each stratum by name; a stratum not listed takes defaultQuota. */
  quota?: Record<string, number>;
  defaultQuota: number;
}

export interface StratumPlan {
  stratum: string;
  population: number;
  taken: number;
}

export function sample(corpus: Transcript[], spec: SampleSpec): { sampled: Transcript[]; plan: StratumPlan[] } {
  const rand = mulberry32(spec.seed);
  const byStratum = new Map<string, Transcript[]>();
  for (const t of corpus) {
    const k = stratumOf(t);
    const list = byStratum.get(k);
    if (list) list.push(t);
    else byStratum.set(k, [t]);
  }
  const sampled: Transcript[] = [];
  const plan: StratumPlan[] = [];
  for (const stratum of [...byStratum.keys()].sort()) {
    // Sorted by id before the shuffle so the draw does not depend on the order the corpus was built in.
    const pool = [...(byStratum.get(stratum) ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const a = pool[i];
      const b = pool[j];
      if (a && b) {
        pool[i] = b;
        pool[j] = a;
      }
    }
    const take = Math.min(pool.length, spec.quota?.[stratum] ?? spec.defaultQuota);
    sampled.push(...pool.slice(0, take));
    plan.push({ stratum, population: pool.length, taken: take });
  }
  return { sampled, plan };
}
