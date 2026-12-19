import assert from "node:assert/strict";

export { assert };

/** One test case: it throws when the implementation under test is wrong. */
export type Case<F> = { name: string; run: (impl: F) => void };

/** A deliberately wrong solution, and the one case that has to catch it. */
export type Wrong<F> = { impl: F; caughtBy: string; why: string };

export type Challenge<F> = {
  id: string;
  /** The text a model or a person is given. */
  prompt: string;
  reference: F;
  cases: Case<F>[];
  wrong: Record<string, Wrong<F>>;
};

/** The names of the cases this implementation fails. Empty means it passes everything. */
export function failing<F>(c: Challenge<F>, impl: F): string[] {
  const out: string[] = [];
  for (const k of c.cases) {
    try {
      k.run(impl);
    } catch {
      out.push(k.name);
    }
  }
  return out;
}

export type Verdict = {
  id: string;
  cases: number;
  wrong: number;
  /** Cases the reference solution fails: the tests are wrong. */
  referenceFailures: string[];
  /** Wrong solutions that every case accepts: the tests are too weak. */
  survivors: string[];
  /** Wrong solutions that fail, but not on the case that was written for them. */
  misses: string[];
};

/**
 * A challenge is only usable when its tests accept the reference, reject every
 * wrong solution, and reject each wrong solution on the case written for it.
 */
export function verify<F>(c: Challenge<F>): Verdict {
  const referenceFailures = failing(c, c.reference);
  const survivors: string[] = [];
  const misses: string[] = [];
  for (const [name, w] of Object.entries(c.wrong)) {
    const failed = failing(c, w.impl);
    if (failed.length === 0) survivors.push(name);
    else if (!failed.includes(w.caughtBy)) misses.push(`${name}: expected ${w.caughtBy}, failed ${failed.join(", ")}`);
  }
  return {
    id: c.id,
    cases: c.cases.length,
    wrong: Object.keys(c.wrong).length,
    referenceFailures,
    survivors,
    misses,
  };
}

export function clean(v: Verdict): boolean {
  return v.referenceFailures.length === 0 && v.survivors.length === 0 && v.misses.length === 0;
}
