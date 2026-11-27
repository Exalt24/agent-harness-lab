// LIFESPAN: permanent
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cost/cli.ts";
import { importHermes, parseHermesSessions } from "../src/cost/hermes.ts";
import { readLedger } from "../src/cost/ledger.ts";
import { costOf, loadPrices } from "../src/cost/prices.ts";
import { buildReport } from "../src/cost/report.ts";

// The token counts of one real cron session of the monthly report job, as `hermes sessions export` wrote them.
const REAL = { id: "local-41ef", model: "gemini-3-flash-preview", started_at: 1795799853.58, input_tokens: 29768, output_tokens: 5792, cache_read_tokens: 44776, api_call_count: 4, estimated_cost_usd: 0.0344988 };
const PRICES = join(import.meta.dirname, "..", "pricing", "prices.json");

function withFiles(rows: unknown[], fn: (sessions: string, ledger: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "hermes-"));
  try {
    const sessions = join(dir, "s.jsonl");
    writeFileSync(sessions, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    fn(sessions, join(dir, "l.jsonl"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("hermes: the prompt is input plus cache reads, the cached part is the cache reads, the row counts every call", () => {
  withFiles([REAL], (s, l) => {
    assert.deepEqual(importHermes(s, l, { agent: "hermes-cost-report", task: "monthly-report" }), { added: 1, skipped: 0 });
    const [r] = readLedger(l);
    assert.equal(r!.promptTokens, 29768 + 44776);
    assert.equal(r!.cachedTokens, 44776);
    assert.equal(r!.completionTokens, 5792);
    assert.equal(r!.calls, 4);
    assert.equal(r!.ref, "local-41ef");
    assert.match(r!.ts, /^2026-11-27T1[67]:/);
  });
});

test("hermes: our price table gives the same dollars as the cost Hermes estimated for that session", () => {
  const table = loadPrices(PRICES);
  const cost = costOf({ promptTokens: REAL.input_tokens + REAL.cache_read_tokens, completionTokens: REAL.output_tokens, cachedTokens: REAL.cache_read_tokens }, table.models[REAL.model]!);
  assert.ok(Math.abs(cost - REAL.estimated_cost_usd) < 1e-6, `${cost} against ${REAL.estimated_cost_usd}`);
});

test("hermes: importing twice adds each session once", () => {
  withFiles([REAL, { ...REAL, id: "local-9" }], (s, l) => {
    const who = { agent: "a", task: "t" };
    assert.deepEqual(importHermes(s, l, who), { added: 2, skipped: 0 });
    assert.deepEqual(importHermes(s, l, who), { added: 0, skipped: 2 });
    assert.equal(readLedger(l).length, 2);
  });
});

test("hermes: the report counts the calls a session row stands for", () => {
  withFiles([REAL], (s, l) => {
    importHermes(s, l, { agent: "hermes-cost-report", task: "monthly-report" });
    const rep = buildReport(readLedger(l), loadPrices(PRICES), "2026-11");
    assert.equal(rep.total.calls, 4);
    assert.ok(Math.abs(rep.total.costUsd - REAL.estimated_cost_usd) < 1e-6);
  });
});

test("hermes: a malformed export line is refused with its line number", () => {
  assert.throws(() => parseHermesSessions("{not valid"), /line 1/);
  assert.throws(() => parseHermesSessions(JSON.stringify({ ...REAL, input_tokens: "many" })), /usable input_tokens/);
  assert.throws(() => parseHermesSessions(JSON.stringify({ ...REAL, id: 7 })), /no id or model/);
});

test("hermes: the import command line needs all four options", () => {
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal(main(["import-hermes", "--sessions", "x"]), 64);
  } finally {
    console.error = err;
  }
});
