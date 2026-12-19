import { test } from "node:test";
import assert from "node:assert/strict";
import { challenges } from "../challenges/index.ts";
import { clean, failing, verify } from "../challenges/harness.ts";

for (const c of challenges) {
  test(`${c.id}: the reference passes every case`, () => {
    assert.deepEqual(failing(c, c.reference), []);
  });

  for (const [name, w] of Object.entries(c.wrong)) {
    test(`${c.id}: the wrong solution ${name} fails the case written for it`, () => {
      const failed = failing(c, w.impl);
      assert.ok(failed.length > 0, `${name} passes every case, so the tests are too weak`);
      assert.ok(failed.includes(w.caughtBy), `${name} should fail "${w.caughtBy}" but failed ${failed.join(", ")}`);
    });
  }

  test(`${c.id}: the whole challenge verifies clean`, () => {
    assert.ok(clean(verify(c)));
  });
}

test("a case that accepts a wrong solution is reported as a survivor", () => {
  const c = challenges[0];
  assert.ok(c);
  const weak = { ...c, cases: c.cases.filter((k: { name: string }) => k.name === "empty input") };
  const v = verify(weak);
  assert.ok(v.survivors.length > 0);
  assert.equal(clean(v), false);
});

test("a wrong solution that fails on the wrong case is reported as a miss", () => {
  const c = challenges[0];
  assert.ok(c);
  const noSort = c.wrong.noSort;
  assert.ok(noSort);
  const v = verify({ ...c, wrong: { noSort: { ...noSort, caughtBy: "empty input" } } });
  assert.equal(v.misses.length, 1);
  assert.equal(clean(v), false);
});

test("a reference that fails a case is reported", () => {
  const c = challenges[1];
  assert.ok(c);
  const broken = { ...c, reference: () => -1 };
  assert.ok(verify(broken).referenceFailures.length > 0);
});
