import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readLedgers } from "../src/cost/ledger.ts";
import { costOf, loadPrices } from "../src/cost/prices.ts";
import { RESULTS, ROOT } from "./runtime.ts";

// Prints the results tables for the README straight from the saved result files, so a number in the
// README can be traced to a file. Run it with: npm run bench:table

interface Totals {
  calls: number;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  costUsd: number;
}
interface Score {
  correct: number;
  n: number;
  ci: { low: number; high: number };
}
interface Variant {
  totals: Totals;
  quality: Score;
  [k: string]: unknown;
}

const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;
const usd = (x: number): string => `$${x.toFixed(x < 0.01 ? 5 : 4)}`;
const int = (x: number): string => x.toLocaleString("en-US");
const q = (s: Score): string => `${s.correct}/${s.n} (${pct(s.ci.low)} to ${pct(s.ci.high)})`;

// Positive means the new cost is lower than the baseline, negative means it is higher.
export function saving(before: number, after: number): string {
  if (before === 0) return "n/a";
  const drop = (before + -after) / before;
  return `${(drop * 100).toFixed(1)}%`;
}

function load(prefix: string): { file: string; data: any }[] {
  return readdirSync(RESULTS)
    .filter((f) => f.endsWith(".json") && f.slice(11).startsWith(prefix))
    .sort()
    .map((file) => ({ file, data: JSON.parse(readFileSync(join(RESULTS, file), "utf8")) }));
}

function caching(): void {
  for (const { file, data } of load("caching")) {
    console.log(`\n### Prompt layout and provider caching (${file})\n`);
    console.log("| Model | Layout | Prompt tokens | Cached tokens | Output tokens | List price cost | Cost saved | Answers correct (95% CI) | Same answer in both layouts |");
    console.log("|---|---|---:|---:|---:|---:|---:|---|---|");
    for (const run of data.runs as { model: string; trials: { layout: string; id: string; answer: string }[]; variants: Record<string, Variant & { callsWithCachedTokens: number }> }[]) {
      const answers = (layout: string) => new Map(run.trials.filter((t) => t.layout === layout).map((t) => [t.id, t.answer]));
      const a = answers("naive");
      const b = answers("stable");
      const same = [...a].filter(([id, ans]) => b.get(id) === ans).length;
      const agree = `${same} of ${a.size} questions`;
      const naive = run.variants["naive"]!;
      const stable = run.variants["stable"]!;
      const rows: [string, Variant & { callsWithCachedTokens: number }, string][] = [
        ["header in front", naive, "baseline"],
        ["header after the stable block", stable, saving(naive.totals.costUsd, stable.totals.costUsd)],
      ];
      for (const [name, v, change] of rows) {
        const hits = `${int(v.totals.cachedTokens)} (${v.callsWithCachedTokens} of ${v.totals.calls} calls)`;
        console.log(`| ${run.model} | ${name} | ${int(v.totals.promptTokens)} | ${hits} | ${int(v.totals.completionTokens)} | ${usd(v.totals.costUsd)} | ${change} | ${q(v.quality)} | ${name === "header in front" ? agree : ""} |`);
      }
    }
  }
}

// Caching read straight from the ledgers, for runs whose answers were not saved. Only questions that
// were asked under both layouts count, so the two columns cover the same questions.
function cachingFromLedger(): void {
  const prices = loadPrices(join(ROOT, "pricing", "prices.json"));
  const rows = readLedgers([RESULTS]).filter((r) => r.task.startsWith("caching/"));
  type Row = (typeof rows)[number];
  const byModel = new Map<string, Map<string, { naive?: Row; stable?: Row }>>();
  for (const r of rows) {
    const [, variant, q] = r.task.split("/") as [string, string, string];
    const [model, layout] = variant.split(":") as [string, "naive" | "stable"];
    const qs = byModel.get(model) ?? new Map();
    byModel.set(model, qs);
    const pair = qs.get(q) ?? {};
    pair[layout] = r;
    qs.set(q, pair);
  }
  console.log("\n### Prompt layout and provider caching, token counts from the ledger\n");
  console.log("| Model | Questions asked under both layouts | Layout | Prompt tokens | Cached tokens | Calls with cached tokens | Output tokens | List price cost | Cost saved |");
  console.log("|---|---:|---|---:|---:|---:|---:|---:|---:|");
  for (const [model, qs] of byModel) {
    const both = [...qs.values()].filter((p) => p.naive && p.stable);
    const sum = (layout: "naive" | "stable") => {
      const t = { p: 0, c: 0, o: 0, hits: 0, cost: 0 };
      for (const pair of both) {
        const r = pair[layout]!;
        t.p += r.promptTokens;
        t.c += r.cachedTokens;
        t.o += r.completionTokens;
        t.hits += r.cachedTokens > 0 ? 1 : 0;
        t.cost += costOf({ promptTokens: r.promptTokens, completionTokens: r.completionTokens, cachedTokens: r.cachedTokens }, prices.models[model]!);
      }
      return t;
    };
    const a = sum("naive");
    const b = sum("stable");
    console.log(`| ${model} | ${both.length} | header in front | ${int(a.p)} | ${int(a.c)} | ${a.hits} | ${int(a.o)} | ${usd(a.cost)} | baseline |`);
    console.log(`| ${model} | ${both.length} | header after the stable block | ${int(b.p)} | ${int(b.c)} | ${b.hits} | ${int(b.o)} | ${usd(b.cost)} | ${saving(a.cost, b.cost)} |`);
  }
}

function trimming(): void {
  for (const { file, data } of load("trimming")) {
    console.log(`\n### History trimming and rolling summary (${file})\n`);
    console.log(`Model ${data.model}, ${data.histories} history, ${data.questions} questions.\n`);
    console.log("| Variant | Mean prompt tokens per question | Prompt tokens | Cached tokens | Output tokens | List price cost | Cost saved | Correct overall | Early | Middle | Late |");
    console.log("|---|---:|---:|---:|---:|---:|---:|---|---|---|---|");
    const full = data.variants["full"] as Variant;
    for (const name of ["full", "trim", "summary"]) {
      const v = data.variants[name] as Variant & { byPosition: Record<string, Score>; meanPromptTokensPerQuestion: number };
      const change = name === "full" ? "baseline" : saving(full.totals.costUsd, v.totals.costUsd);
      const pos = ["early", "middle", "late"].map((p) => q(v.byPosition[p]!)).join(" | ");
      console.log(`| ${name} | ${int(Math.round(v.meanPromptTokensPerQuestion))} | ${int(v.totals.promptTokens)} | ${int(v.totals.cachedTokens)} | ${int(v.totals.completionTokens)} | ${usd(v.totals.costUsd)} | ${change} | ${q(v.quality)} | ${pos} |`);
    }
  }
}

type BatchVariant = Variant & { latencyMs: { sumOfCalls: number; slowestCall: number; calls: number }; finishReason?: string; replyStatus?: string; unanswered?: number[]; stray?: number[]; duplicates?: number[] };
type BatchTrial = { variant: string; id: string; answer: string };

const sec = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

function batching(): void {
  for (const { file, data } of load("batching")) {
    console.log(`\n### Batching questions into one request (${file})\n`);
    console.log(`Model ${data.model}, ${data.questions} questions about a handbook of ${data.handbookLines} product lines, temperature ${data.temperature}.`);
    if (!data.complete) console.log(`\nPARTIAL RUN: ${data.partial}. ${String(data.error).slice(0, 120)}\n`);
    else console.log();
    console.log("| Variant | Requests | Prompt tokens | Cached tokens | Output tokens | List price cost | Cost saved | Answers right (95% CI) | Model time, sum of calls | Slowest call |");
    console.log("|---|---:|---:|---:|---:|---:|---:|---|---:|---:|");
    const single = data.variants["single"] as BatchVariant | undefined;
    const batch = data.variants["batch"] as BatchVariant | undefined;
    const rows: [string, BatchVariant | undefined, string][] = [
      ["one request per question", single, "baseline"],
      ["one request for all questions", batch, single && batch ? saving(single.totals.costUsd, batch.totals.costUsd) : "n/a"],
    ];
    for (const [name, v, change] of rows) {
      if (!v) continue;
      console.log(`| ${name} | ${v.totals.calls} | ${int(v.totals.promptTokens)} | ${int(v.totals.cachedTokens)} | ${int(v.totals.completionTokens)} | ${usd(v.totals.costUsd)} | ${change} | ${q(v.quality)} | ${sec(v.latencyMs.sumOfCalls)} | ${sec(v.latencyMs.slowestCall)} |`);
    }
    if (batch) {
      console.log(`\nBatch reply: ${batch.replyStatus}, finish reason ${batch.finishReason}, unanswered numbers [${(batch.unanswered ?? []).join(", ")}], stray [${(batch.stray ?? []).join(", ")}], answered twice [${(batch.duplicates ?? []).join(", ")}].`);
      const trials = data.trials as BatchTrial[];
      const a = new Map(trials.filter((t) => t.variant === "single").map((t) => [t.id, t.answer.trim().toLowerCase()]));
      const b = trials.filter((t) => t.variant === "batch");
      const same = b.filter((t) => a.get(t.id) === t.answer.trim().toLowerCase()).length;
      console.log(`The two ways gave the same answer text for ${same} of ${b.length} questions.`);
    }
  }
}

type RoutingVariant = Variant & Record<string, any>;

function routingRow(name: string, v: RoutingVariant, change: string, source: string): string {
  return `| ${name} | ${source} | ${v.totals.calls} | ${usd(v.totals.costUsd)} | ${usd(v.costPerTaskUsd)} | ${change} | ${q(v.quality)} | ${q(v.plainTasks)} | ${q(v.hardTasks)} | ${v.sentToPremium} | ${v.escalatedAfterCheap} | ${v.acceptedFromCheapButWrong} |`;
}

const ROUTING_HEAD = [
  "| Variant | Run | Calls | List price cost | Cost per task | Cost saved | Correct (95% CI) | Plain tasks | Hard tasks | Sent to strong tier | Escalated after cheap | Accepted from cheap but wrong |",
  "|---|---|---:|---:|---:|---:|---|---|---|---:|---:|---:|",
];

function routing(): void {
  const files = load("routing");
  const names = ["premium-only", "cheap-only", "cascade", "classifier-cascade"];
  for (const { file, data } of files) {
    console.log(`\n### Routing with an escalation rule (${file})\n`);
    console.log(`Cheap tier ${data.cheapModel}, strong tier ${data.premiumModel}, ${data.tasks} tasks.\n`);
    for (const l of ROUTING_HEAD) console.log(l);
    const base = data.variants["premium-only"] as RoutingVariant | undefined;
    for (const name of names) {
      const v = data.variants[name] as RoutingVariant | undefined;
      if (!v) continue;
      const change = name === "premium-only" ? "baseline" : base ? saving(base.totals.costUsd, v.totals.costUsd) : "n/a";
      console.log(routingRow(name, v, change, file.slice(11, -5)));
    }
  }
  // The combined table: the strong tier thinking run is the baseline. The two variants that never
  // call the strong tier come from the first run, because their calls are the same cheap tier calls.
  const thinking = files.find((f) => f.file.includes("qwen-thinking"));
  const first = files.find((f) => f.file.includes("qwen-no-thinking"));
  if (thinking && first) {
    console.log("\n### Routing, strong tier with thinking on (combined from the two run files)\n");
    for (const l of ROUTING_HEAD) console.log(l);
    const base = thinking.data.variants["premium-only"] as RoutingVariant;
    for (const name of names) {
      const own = thinking.data.variants[name] as RoutingVariant | undefined;
      const v = own ?? (first.data.variants[name] as RoutingVariant);
      const src = own ? thinking.file.slice(11, -5) : first.file.slice(11, -5);
      console.log(routingRow(name, v, name === "premium-only" ? "baseline" : saving(base.totals.costUsd, v.totals.costUsd), src));
    }
  }
}

cachingFromLedger();
caching();
trimming();
routing();
batching();
