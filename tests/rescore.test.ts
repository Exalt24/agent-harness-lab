// LIFESPAN: permanent
import assert from "node:assert/strict";
import { test } from "node:test";
import { RESCORE_NOTE, rescore } from "../bench/rescore.ts";

const trial = (variant: string, position: string, expected: string, answer: string, correct: boolean) => ({ variant, position, expected, answer, correct, hard: false, tier: "cheap" });
const score0 = { correct: 0, n: 0, rate: 0, ci: { low: 0, high: 1 } };

test("rescore: a unit that was scored wrong becomes right, tokens and cost are left alone, and the file is marked", () => {
  const data = {
    variants: {
      full: { totals: { costUsd: 0.5 }, quality: score0, byPosition: { early: score0, middle: score0, late: score0 } },
    },
    trials: [trial("full", "early", "9", "9 days", false), trial("full", "middle", "9", "None.", false), trial("full", "late", "7", "7", true)],
  };
  const changed = rescore(data, RESCORE_NOTE);
  assert.equal(changed, 1);
  assert.equal(data.variants.full.quality.correct, 2);
  assert.equal(data.variants.full.quality.n, 3);
  assert.equal(data.variants.full.byPosition.early.correct, 1);
  assert.equal(data.variants.full.byPosition.middle.correct, 0);
  assert.equal(data.variants.full.totals.costUsd, 0.5);
  assert.equal((data as { rescored?: string }).rescored, RESCORE_NOTE);
});

test("rescore: an answer that was scored right but names two numbers becomes wrong", () => {
  const data = {
    variants: { full: { quality: score0, byPosition: { early: score0, middle: score0, late: score0 } } },
    trials: [trial("full", "early", "9", "9 or 10", true), trial("full", "middle", "9", "9", true), trial("full", "late", "9", "9", true)],
  };
  assert.equal(rescore(data, "n"), 1);
  assert.equal(data.variants.full.quality.correct, 2);
  assert.equal(data.variants.full.byPosition.early.correct, 0);
});

test("rescore: a file shape it does not know is refused", () => {
  assert.throws(() => rescore({ variants: {} }, "n"), /not a result file/);
});
