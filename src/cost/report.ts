import { costOf } from "./prices.ts";
import type { PriceTable } from "./prices.ts";
import type { UsageRecord } from "./ledger.ts";

export interface ReportRow {
  agent: string;
  task: string;
  calls: number;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  costUsd: number;
}

export interface Report {
  month: string;
  rows: ReportRow[];
  total: ReportRow;
  // Calls whose model has no entry in the price table. They are counted, never priced as zero in
  // silence: the renderers print them.
  unpriced: Record<string, number>;
  pricesRetrieved: string;
}

// A task name is a path such as "caching/stable/q03". With taskDepth 2 the report groups it as
// "caching/stable", so a month of per item rows reads as one line per kind of task.
export function groupTask(task: string, taskDepth?: number): string {
  if (taskDepth === undefined) return task;
  if (!Number.isInteger(taskDepth) || taskDepth < 1) throw new RangeError("taskDepth must be a whole number of 1 or more");
  return task.split("/").slice(0, taskDepth).join("/");
}

// month is YYYY-MM in UTC. Records are grouped by agent, then task, the biggest spender first.
export function buildReport(records: UsageRecord[], prices: PriceTable, month: string, taskDepth?: number): Report {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`month must look like 2026-11, got "${month}"`);
  const rows = new Map<string, ReportRow>();
  const unpriced: Record<string, number> = {};
  const blank = (agent: string, task: string): ReportRow => ({ agent, task, calls: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, costUsd: 0 });
  const total = blank("TOTAL", "");
  for (const r of records) {
    if (!r.ts.startsWith(month)) continue;
    const task = groupTask(r.task, taskDepth);
    const key = `${r.agent}\u0000${task}`;
    const row = rows.get(key) ?? blank(r.agent, task);
    rows.set(key, row);
    const price = prices.models[r.model];
    let dollars = 0;
    if (price) dollars = costOf({ promptTokens: r.promptTokens, completionTokens: r.completionTokens, cachedTokens: r.cachedTokens }, price);
    else unpriced[r.model] = (unpriced[r.model] ?? 0) + 1;
    for (const t of [row, total]) {
      t.calls += r.calls ?? 1;
      t.promptTokens += r.promptTokens;
      t.cachedTokens += r.cachedTokens;
      t.completionTokens += r.completionTokens;
      t.costUsd += dollars;
    }
  }
  const sorted = [...rows.values()].sort((a, b) => a.agent.localeCompare(b.agent) || b.costUsd - a.costUsd || a.task.localeCompare(b.task));
  return { month, rows: sorted, total, unpriced, pricesRetrieved: prices.retrieved };
}

const money = (x: number): string => `$${x.toFixed(x < 0.01 ? 6 : 4)}`;
const int = (x: number): string => x.toLocaleString("en-US");

function unpricedLine(rep: Report): string | undefined {
  const bad = Object.entries(rep.unpriced);
  if (bad.length === 0) return undefined;
  const names = bad.map(([m, n]) => `${m} (${n} calls)`).join(", ");
  return `UNPRICED: ${names}. These calls are in the token columns and count as $0 in the cost column.`;
}

export function renderMarkdown(rep: Report): string {
  const lines = [
    `# Cost report ${rep.month}`,
    "",
    `Prices as published, retrieved ${rep.pricesRetrieved}. Dollars are token counts times list price, not an invoice.`,
    "",
    "| Agent | Task | Calls | Prompt tokens | Cached | Output tokens | Cost |",
    "|---|---|---:|---:|---:|---:|---:|",
  ];
  for (const r of [...rep.rows, rep.total]) {
    const cells = [r.agent, r.task, int(r.calls), int(r.promptTokens), int(r.cachedTokens), int(r.completionTokens), money(r.costUsd)];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  const bad = unpricedLine(rep);
  if (bad) lines.push("", bad);
  if (rep.rows.length === 0) lines.push("", `No calls were recorded in ${rep.month}.`);
  return lines.join("\n");
}

export function renderText(rep: Report): string {
  const w = Math.max(5, ...rep.rows.map((r) => r.agent.length));
  const t = Math.max(4, ...rep.rows.map((r) => r.task.length));
  const cols = (a: string, b: string, c: string, d: string, e: string, f: string, g: string): string =>
    [a.padEnd(w), b.padEnd(t), c.padStart(6), d.padStart(10), e.padStart(10), f.padStart(8), g.padStart(11)].join("  ");
  const line = (r: ReportRow): string => cols(r.agent, r.task, int(r.calls), int(r.promptTokens), int(r.cachedTokens), int(r.completionTokens), money(r.costUsd));
  const out = [
    `Cost report ${rep.month} (list prices retrieved ${rep.pricesRetrieved}; not an invoice)`,
    cols("agent", "task", "calls", "prompt", "cached", "output", "cost"),
    ...rep.rows.map(line),
    line(rep.total),
  ];
  const bad = unpricedLine(rep);
  if (bad) out.push(bad);
  if (rep.rows.length === 0) out.push(`No calls were recorded in ${rep.month}.`);
  return out.join("\n");
}
