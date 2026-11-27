// LIFESPAN: permanent
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cost/cli.ts";
import { Ledger, readLedgers } from "../src/cost/ledger.ts";
import type { PriceTable } from "../src/cost/prices.ts";
import { buildReport, groupTask } from "../src/cost/report.ts";

const TABLE: PriceTable = { currency: "USD", retrieved: "2026-11-27", models: { cheap: { inputPerMTok: 1, outputPerMTok: 4, source: "https://example.test/prices" } } };
const rec = (agent: string, task: string, p: number, ts = "2026-11-10T10:00:00Z") => ({ ts, agent, task, model: "cheap", promptTokens: p, cachedTokens: 0, completionTokens: 0 });

test("task depth: item level task names group into one line per kind of task", () => {
  assert.equal(groupTask("caching/stable/q03", 2), "caching/stable");
  assert.equal(groupTask("caching/stable/q03"), "caching/stable/q03");
  assert.equal(groupTask("solo", 3), "solo");
  assert.throws(() => groupTask("a/b", 0), RangeError);
  const rep = buildReport([rec("bench", "caching/stable/q01", 1_000_000), rec("bench", "caching/stable/q02", 1_000_000), rec("bench", "caching/naive/q01", 1_000_000)], TABLE, "2026-11", 2);
  assert.deepEqual(rep.rows.map((r) => [r.task, r.calls]).sort(), [["caching/naive", 1], ["caching/stable", 2]]);
  assert.ok(Math.abs(rep.total.costUsd - 3) < 1e-12);
});

test("report: two agents that share a task name keep separate rows", () => {
  const rep = buildReport([rec("finance", "monthly", 1_000_000), rec("sales", "monthly", 2_000_000)], TABLE, "2026-11");
  assert.equal(rep.rows.length, 2);
  assert.deepEqual(rep.rows.map((r) => [r.agent, r.calls]), [["finance", 1], ["sales", 1]]);
});

test("ledgers: a folder is read in name order, several paths are joined, a missing or empty one is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "ledgers-"));
  try {
    new Ledger(join(dir, "b.jsonl")).record({ agent: "b", task: "t", model: "cheap", usage: { promptTokens: 2, completionTokens: 1 }, ts: "2026-11-02T00:00:00Z" });
    new Ledger(join(dir, "a.jsonl")).record({ agent: "a", task: "t", model: "cheap", usage: { promptTokens: 1, completionTokens: 1 }, ts: "2026-11-01T00:00:00Z" });
    writeFileSync(join(dir, "notes.txt"), "not a ledger");
    assert.deepEqual(readLedgers([dir]).map((r) => r.agent), ["a", "b"]);
    assert.deepEqual(readLedgers([join(dir, "b.jsonl"), join(dir, "a.jsonl")]).map((r) => r.agent), ["b", "a"]);
    assert.throws(() => readLedgers([join(dir, "missing.jsonl")]), /not found/);
    const empty = mkdtempSync(join(tmpdir(), "empty-"));
    try {
      assert.throws(() => readLedgers([empty]), /no .jsonl/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli: two --ledger flags and --task-depth work together", () => {
  const dir = mkdtempSync(join(tmpdir(), "cli2-"));
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    new Ledger(join(dir, "l.jsonl")).record({ agent: "a", task: "run/one", model: "cheap", usage: { promptTokens: 1_000_000, completionTokens: 0 }, ts: "2026-11-05T00:00:00Z" });
    new Ledger(join(dir, "m.jsonl")).record({ agent: "a", task: "run/two", model: "cheap", usage: { promptTokens: 1_000_000, completionTokens: 0 }, ts: "2026-11-06T00:00:00Z" });
    const prices = join(dir, "prices.json");
    writeFileSync(prices, JSON.stringify(TABLE));
    const code = main(["report", "--ledger", join(dir, "l.jsonl"), "--ledger", join(dir, "m.jsonl"), "--prices", prices, "--month", "2026-11", "--task-depth", "1"]);
    assert.equal(code, 0);
    assert.match(lines.join("\n"), /a\s+run\s+2\s+2,000,000/);
  } finally {
    console.log = log;
    rmSync(dir, { recursive: true, force: true });
  }
});
