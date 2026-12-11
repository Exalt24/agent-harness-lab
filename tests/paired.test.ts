import assert from "node:assert/strict";
import test from "node:test";
import { compareAll, pairedCompare, runAgreement } from "../eval/paired.ts";
import type { SavedTrial } from "../eval/paired.ts";
import { cohenKappa, holm, mcnemarExact } from "../eval/stats.ts";

const near = (x: number, y: number, eps = 1e-9): void => assert.ok(Math.abs(x - y) < eps, `${x} is not within ${eps} of ${y}`);

test("mcnemarExact: hand computed values", () => {
  near(mcnemarExact(0, 0), 1);
  near(mcnemarExact(5, 0), 2 / 32); // 5 discordant pairs all one way: 2 * (1/32)
  near(mcnemarExact(1, 9), (2 * 11) / 1024); // n=10, lower tail is 1 + 10 over 2^10
  near(mcnemarExact(3, 3), 1); // twice the tail would pass 1 and is capped
  near(mcnemarExact(4, 1), 2 * (1 + 5) / 32);
});

test("mcnemarExact: symmetric, inside 0..1, falls as the split gets lopsided, and survives hundreds of pairs", () => {
  for (let a = 0; a <= 12; a++) {
    for (let b = 0; b <= 12; b++) {
      const p = mcnemarExact(a, b);
      assert.ok(p >= 0 && p <= 1);
      near(p, mcnemarExact(b, a));
    }
  }
  assert.ok(mcnemarExact(10, 0) < mcnemarExact(8, 2));
  assert.ok(mcnemarExact(8, 2) < mcnemarExact(6, 4));
  const big = mcnemarExact(400, 400);
  assert.equal(big, 1);
  assert.ok(Number.isFinite(mcnemarExact(900, 100)) && mcnemarExact(900, 100) < 1e-100);
});

test("mcnemarExact: a count that is not a whole number throws", () => {
  assert.throws(() => mcnemarExact(-1, 2), RangeError);
  assert.throws(() => mcnemarExact(1.5, 2), RangeError);
});

test("holm: hand computed, keeps input order, never below the raw value and never above 1", () => {
  const adj = holm([0.01, 0.04, 0.03]);
  near(adj[0]!, 0.03);
  near(adj[1]!, 0.06);
  near(adj[2]!, 0.06);
  assert.deepEqual(holm([]), []);
  near(holm([0.6])[0]!, 0.6);
  const raw = [0.2, 0.001, 0.5, 0.04, 0.04];
  const out = holm(raw);
  raw.forEach((p, i) => {
    assert.ok(out[i]! >= p - 1e-12 && out[i]! <= 1);
  });
  near(Math.max(...holm([0.4, 0.4, 0.4])), 1);
});

test("holm: the smallest p of six no-difference tests is multiplied by six", () => {
  const out = holm([0.04, 0.5, 0.6, 0.7, 0.8, 0.9]);
  near(out[0]!, 0.24);
});

test("cohenKappa: hand computed, perfect, none and undefined cases", () => {
  near(cohenKappa([true, true, false, false], [true, false, false, false])!, 0.5);
  near(cohenKappa([true, false, true, false], [true, false, true, false])!, 1);
  near(cohenKappa([true, true, false, false], [false, false, true, true])!, -1);
  assert.equal(cohenKappa([true, true, true], [true, true, true]), null);
  assert.equal(cohenKappa([], []), null);
  assert.throws(() => cohenKappa([true], [true, false]), RangeError);
});

function grid(config: string, outcomes: string[], theCase = "c"): SavedTrial[] {
  return outcomes.map((outcome, trial) => ({ case: theCase, config, trial, outcome }));
}

test("pairedCompare: counts matched pairs, drops an ERROR on either side and counts it", () => {
  const trials = [
    ...grid("A", ["pass", "pass", "fail", "pass", "error", "pass"]),
    ...grid("B", ["pass", "fail", "fail", "pass", "pass", "error"]),
  ];
  const r = pairedCompare(trials, "A", "B");
  assert.equal(r.pairs, 4);
  assert.equal(r.bothPass, 2);
  assert.equal(r.bothFail, 1);
  assert.equal(r.onlyA, 1);
  assert.equal(r.onlyB, 0);
  assert.equal(r.droppedErrors, 2);
  near(r.p, 1);
});

test("pairedCompare: a trial with no partner is not a pair, and the case filter applies to both sides", () => {
  const trials = [
    ...grid("A", ["pass", "pass", "pass"], "x"),
    ...grid("B", ["fail", "fail"], "x"),
    ...grid("A", ["fail", "fail"], "y"),
    ...grid("B", ["pass", "pass"], "y"),
  ];
  const onlyX = pairedCompare(trials, "A", "B", ["x"]);
  assert.equal(onlyX.pairs, 2);
  assert.equal(onlyX.onlyA, 2);
  const all = pairedCompare(trials, "A", "B");
  assert.equal(all.pairs, 4);
  assert.equal(all.onlyA, 2);
  assert.equal(all.onlyB, 2);
  near(all.p, 1);
});

test("pairedCompare: swapping the two configurations swaps the counts and keeps the p value", () => {
  const trials = [...grid("A", ["pass", "pass", "pass", "pass", "pass", "fail"]), ...grid("B", ["fail", "fail", "fail", "pass", "fail", "fail"])];
  const ab = pairedCompare(trials, "A", "B");
  const ba = pairedCompare(trials, "B", "A");
  assert.equal(ab.onlyA, ba.onlyB);
  assert.equal(ab.onlyB, ba.onlyA);
  near(ab.p, ba.p);
});

test("compareAll: three configurations give three pairs and the Holm column is never below the raw one", () => {
  const trials = [...grid("A", Array(12).fill("pass")), ...grid("B", Array(12).fill("fail")), ...grid("C", ["pass", "fail", "pass", "fail", "pass", "fail", "pass", "fail", "pass", "fail", "pass", "fail"])];
  const rows = compareAll(trials, ["A", "B", "C"]);
  assert.equal(rows.length, 3);
  for (const r of rows) assert.ok(r.pHolm >= r.p - 1e-12);
  const ab = rows.find((r) => r.a === "A" && r.b === "B")!;
  near(ab.p, 2 / 4096);
});

test("runAgreement: matches by config, case and trial number, skips ERROR, and a rerun that always agrees gives kappa 1", () => {
  const first = [...grid("A", ["pass", "fail", "pass", "fail", "error"])];
  const second = [...grid("A", ["pass", "fail", "pass", "fail", "pass"])];
  const r = runAgreement(first, second);
  assert.equal(r.items, 4);
  near(r.kappa!, 1);
  near(r.agreement!, 1);
  const flipped = [...grid("A", ["fail", "pass", "fail", "pass", "pass"])];
  near(runAgreement(first, flipped).kappa!, -1);
});
