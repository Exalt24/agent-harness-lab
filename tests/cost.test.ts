// LIFESPAN: permanent
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cost/cli.ts";
import { Ledger, MeteredClient, readLedger, readLedgers } from "../src/cost/ledger.ts";
import { costOf, loadPrices } from "../src/cost/prices.ts";
import type { ModelPrice, PriceTable } from "../src/cost/prices.ts";
import { buildReport, groupTask, renderMarkdown, renderText } from "../src/cost/report.ts";
import { script, ScriptedModel } from "../src/model.ts";

const PRICE: ModelPrice = { inputPerMTok: 1, outputPerMTok: 4, cachedInputPerMTok: 0.1, source: "https://example.test/prices" };
const TABLE: PriceTable = { currency: "USD", retrieved: "2026-11-27", models: { cheap: PRICE, dear: { inputPerMTok: 10, outputPerMTok: 40, source: "https://example.test/prices" } } };
const OPTS = { numCtx: 0, timeoutMs: 1000 };

const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`);

test("cost: uncached tokens at the input rate, output at the output rate", () => {
  near(costOf({ promptTokens: 1_000_000, completionTokens: 500_000 }, PRICE), 1 + 2);
});

test("cost: cached tokens leave the full rate part and are billed at the cached rate", () => {
  // 1M prompt of which 600k cached: 400k at 1.00 + 600k at 0.10 = 0.46, plus 250k output at 4.00 = 1.00
  near(costOf({ promptTokens: 1_000_000, completionTokens: 250_000, cachedTokens: 600_000 }, PRICE), 0.46 + 1);
});

test("cost: without a cached rate, cached tokens cost the full input price", () => {
  near(costOf({ promptTokens: 1_000_000, completionTokens: 0, cachedTokens: 1_000_000 }, TABLE.models["dear"]!), 10);
});

test("cost: impossible token counts throw instead of pricing", () => {
  assert.throws(() => costOf({ promptTokens: 10, completionTokens: 0, cachedTokens: 11 }, PRICE), RangeError);
  assert.throws(() => costOf({ promptTokens: -1, completionTokens: 0 }, PRICE), RangeError);
  assert.throws(() => costOf({ promptTokens: 1, completionTokens: -1 }, PRICE), RangeError);
});

test("prices: the committed table loads, every model has a source, cached never costs more than fresh input", () => {
  const t = loadPrices(join(import.meta.dirname, "..", "pricing", "prices.json"));
  assert.ok(Object.keys(t.models).length >= 2);
  for (const [name, p] of Object.entries(t.models)) {
    assert.match(p.source, /^https:\/\//, name);
    if (p.cachedInputPerMTok !== undefined) assert.ok(p.cachedInputPerMTok <= p.inputPerMTok, name);
  }
});

test("prices: a table with a negative rate or no source is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "prices-"));
  try {
    const bad = (models: unknown): string => {
      const p = join(dir, "p.json");
      writeFileSync(p, JSON.stringify({ currency: "USD", retrieved: "2026-11-27", models }));
      return p;
    };
    assert.throws(() => loadPrices(bad({ m: { inputPerMTok: -1, outputPerMTok: 1, source: "https://x.test" } })), /negative/);
    assert.throws(() => loadPrices(bad({ m: { inputPerMTok: 1, outputPerMTok: 1, source: "" } })), /no source/);
    assert.doesNotThrow(() => loadPrices(bad({ m: { inputPerMTok: 1, outputPerMTok: 1, source: "https://x.test" } })));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ledger: a metered call records the provider's usage under its agent, task and model", async () => {
  const ledger = new Ledger();
  const inner = new ScriptedModel([script.text("hi", { usage: { promptTokens: 120, completionTokens: 7, cachedTokens: 100 } })]);
  const metered = new MeteredClient(inner, ledger, { agent: "finance", task: "monthly-report", model: "cheap" });
  await metered.chat([{ role: "user", content: "x" }], [], OPTS);
  const [r] = ledger.records();
  assert.deepEqual({ ...r, ts: "" }, { ts: "", agent: "finance", task: "monthly-report", model: "cheap", promptTokens: 120, cachedTokens: 100, completionTokens: 7 });
});

test("ledger: usage with no cached figure is recorded as 0 cached, and setTask changes the task for later calls", async () => {
  const ledger = new Ledger();
  const inner = new ScriptedModel([script.text("a", { usage: { promptTokens: 5, completionTokens: 1 } }), script.text("b", { usage: { promptTokens: 6, completionTokens: 2 } })]);
  const metered = new MeteredClient(inner, ledger, { agent: "a", task: "t1", model: "cheap" });
  await metered.chat([], [], OPTS);
  metered.setTask("t2");
  await metered.chat([], [], OPTS);
  assert.deepEqual(ledger.records().map((r) => [r.task, r.cachedTokens]), [["t1", 0], ["t2", 0]]);
});

test("ledger: a call that fails reported no tokens, so nothing is recorded", async () => {
  const ledger = new Ledger();
  const metered = new MeteredClient(new ScriptedModel([script.http(503)]), ledger, { agent: "a", task: "t", model: "cheap" });
  await assert.rejects(metered.chat([], [], OPTS));
  assert.equal(ledger.records().length, 0);
});

test("ledger: the file round trips and a corrupt line is refused with its line number", () => {
  const dir = mkdtempSync(join(tmpdir(), "ledger-"));
  try {
    const path = join(dir, "l.jsonl");
    const ledger = new Ledger(path);
    ledger.record({ agent: "a", task: "t", model: "cheap", usage: { promptTokens: 9, completionTokens: 3, cachedTokens: 4 }, ts: "2026-11-02T00:00:00Z" });
    assert.deepEqual(readLedger(path), ledger.records());
    writeFileSync(path, `${readFileSync(path, "utf8")}{not valid\n`);
    assert.throws(() => readLedger(path), /line 2/);
    writeFileSync(path, '{"ts":"2026-11-02","agent":"a","task":"t","model":"m","promptTokens":-5,"cachedTokens":0,"completionTokens":1}\n');
    assert.throws(() => readLedger(path), /bad promptTokens/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const rec = (agent: string, task: string, model: string, p: number, c: number, o: number, ts = "2026-11-10T10:00:00Z") => ({ ts, agent, task, model, promptTokens: p, cachedTokens: c, completionTokens: o });

test("report: grouped by agent and task, totals equal the sum of the rows, priced from the table", () => {
  const rep = buildReport(
    [rec("finance", "monthly", "cheap", 1_000_000, 0, 0), rec("finance", "monthly", "cheap", 1_000_000, 0, 250_000), rec("finance", "debts", "dear", 100_000, 0, 0), rec("watch", "scan", "cheap", 500_000, 500_000, 0)],
    TABLE,
    "2026-11",
  );
  const row = (a: string, t: string) => rep.rows.find((r) => r.agent === a && r.task === t)!;
  near(row("finance", "monthly").costUsd, 1 + 1 + 1);
  assert.equal(row("finance", "monthly").calls, 2);
  near(row("finance", "debts").costUsd, 1);
  near(row("watch", "scan").costUsd, 0.05);
  near(rep.total.costUsd, rep.rows.reduce((a, r) => a + r.costUsd, 0));
  assert.equal(rep.total.calls, 4);
  assert.equal(rep.rows[0]!.agent, "finance", "agents sorted by name");
  assert.equal(rep.rows[0]!.task, "monthly", "within an agent the biggest spender first");
});

test("report: only calls inside the month count", () => {
  const rep = buildReport([rec("a", "t", "cheap", 1_000_000, 0, 0, "2026-10-31T23:59:59Z"), rec("a", "t", "cheap", 1_000_000, 0, 0, "2026-11-01T00:00:00Z"), rec("a", "t", "cheap", 1_000_000, 0, 0, "2026-12-01T00:00:00Z")], TABLE, "2026-11");
  assert.equal(rep.total.calls, 1);
  near(rep.total.costUsd, 1);
  assert.throws(() => buildReport([], TABLE, "2026-13"), /month must look like/);
  assert.throws(() => buildReport([], TABLE, "November"), /month must look like/);
});

test("report: a model missing from the price table is named, counted and never priced silently", () => {
  const rep = buildReport([rec("a", "t", "mystery", 1000, 0, 10), rec("a", "t", "cheap", 1_000_000, 0, 0)], TABLE, "2026-11");
  assert.deepEqual(rep.unpriced, { mystery: 1 });
  near(rep.total.costUsd, 1);
  assert.equal(rep.total.calls, 2, "its tokens are still counted");
  assert.match(renderMarkdown(rep), /UNPRICED: mystery \(1 calls\)/);
  assert.match(renderText(rep), /UNPRICED: mystery \(1 calls\)/);
  assert.equal(Object.keys(buildReport([rec("a", "t", "cheap", 1, 0, 1)], TABLE, "2026-11").unpriced).length, 0);
});

test("report: an empty month says so instead of printing a bare table", () => {
  assert.match(renderText(buildReport([], TABLE, "2026-11")), /No calls were recorded in 2026-11/);
  assert.match(renderMarkdown(buildReport([], TABLE, "2026-11")), /No calls were recorded in 2026-11/);
});

function withCli(args: (dir: string) => string[], setup: (ledger: Ledger, dir: string) => void): { code: number; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "cli-"));
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    const ledger = new Ledger(join(dir, "l.jsonl"));
    setup(ledger, dir);
    const code = main(args(dir));
    return { code, out: lines.join("\n") };
  } finally {
    console.log = log;
    rmSync(dir, { recursive: true, force: true });
  }
}

function priceFile(dir: string): string {
  const p = join(dir, "prices.json");
  writeFileSync(p, JSON.stringify(TABLE));
  return p;
}

test("cli: report prints each agent and task with its cost, and exits 0", () => {
  const { code, out } = withCli(
    (d) => ["report", "--ledger", join(d, "l.jsonl"), "--prices", priceFile(d), "--month", "2026-11"],
    (l) => {
      l.record({ agent: "finance", task: "monthly", model: "cheap", usage: { promptTokens: 1_000_000, completionTokens: 0 }, ts: "2026-11-05T00:00:00Z" });
    },
  );
  assert.equal(code, 0);
  assert.match(out, /finance\s+monthly\s+1\s+1,000,000\s+0\s+0\s+\$1\.0000/);
});

test("cli: --strict fails when a model cannot be priced, and plain mode still reports it", () => {
  const setup = (l: Ledger) => void l.record({ agent: "a", task: "t", model: "mystery", usage: { promptTokens: 10, completionTokens: 1 }, ts: "2026-11-05T00:00:00Z" });
  const strict = withCli((d) => ["report", "--ledger", join(d, "l.jsonl"), "--prices", priceFile(d), "--month", "2026-11", "--strict"], setup);
  assert.equal(strict.code, 2);
  const plain = withCli((d) => ["report", "--ledger", join(d, "l.jsonl"), "--prices", priceFile(d), "--month", "2026-11"], setup);
  assert.equal(plain.code, 0);
  assert.match(plain.out, /UNPRICED: mystery/);
});

test("cli: a missing ledger flag or an unknown command is a usage error", () => {
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal(main([]), 64);
    assert.equal(main(["report"]), 64);
  } finally {
    console.error = err;
  }
});
