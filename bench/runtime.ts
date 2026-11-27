import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GeminiClient } from "../src/gemini.ts";
import type { ChatOptions, ModelClient } from "../src/model.ts";
import { OpenAICompatClient } from "../src/openai_compat.ts";
import { Ledger, MeteredClient } from "../src/cost/ledger.ts";
import type { UsageRecord } from "../src/cost/ledger.ts";
import { costOf, loadPrices } from "../src/cost/prices.ts";
import type { PriceTable } from "../src/cost/prices.ts";
import { wilson } from "../eval/stats.ts";
import { PacedClient } from "./pacing.ts";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const RESULTS = join(ROOT, "bench", "results");
export const OPTIONS: ChatOptions = { temperature: 0, numCtx: 0, timeoutMs: 120_000 };

// Trimming and routing run on Groq: the small model is the cheap tier, the larger one the strong
// tier. Caching runs on Gemini models because those report their own cache hits.
export const CHEAP_MODEL = "openai/gpt-oss-20b";
export const PREMIUM_MODEL = "qwen/qwen3.8-27b";
export const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"];

export interface Bench {
  ledger: Ledger;
  prices: PriceTable;
  client(model: string, agent: string, task: string): MeteredClient;
  // Milliseconds the last successful call to this model took, without the waits that pace the run.
  lastCallMs(model: string): number;
}

function keyFor(model: string): string {
  const name = model.startsWith("gemini") ? "GEMINI_API_KEY" : "GROQ_API_KEY";
  const value = process.env[name];
  if (!value) throw new Error(`set ${name} to run a benchmark on ${model}`);
  return value;
}

function innerFor(model: string): ModelClient {
  const apiKey = keyFor(model);
  if (model.startsWith("gemini")) return new GeminiClient(model, { apiKey });
  return new OpenAICompatClient(model, {
    apiKey,
    baseUrl: "https://api.groq.com/openai/v1",
    maxCompletionTokens: 2048,
    // The cheap tier thinks a little, the strong tier thinks at medium depth. Qwen answers without
    // thinking unless an effort is sent, and a first run without it is kept in bench/results.
    ...(model.startsWith("openai/") ? { reasoningEffort: "low" as const } : { reasoningEffort: "medium" as const }),
  });
}

export function makeBench(ledgerPath: string, gapMs = 1200): Bench {
  mkdirSync(dirname(ledgerPath), { recursive: true });
  const ledger = new Ledger(ledgerPath);
  const prices = loadPrices(join(ROOT, "pricing", "prices.json"));
  const paced = new Map<string, PacedClient>();
  return {
    ledger,
    prices,
    client(model, agent, task) {
      if (!prices.models[model]) throw new Error(`no price for ${model} in pricing/prices.json`);
      let p = paced.get(model);
      if (!p) {
        p = new PacedClient(innerFor(model), { gapMs });
        paced.set(model, p);
      }
      return new MeteredClient(p, ledger, { agent, task, model });
    },
    lastCallMs: (model) => paced.get(model)?.lastCallMs ?? 0,
  };
}

export interface Totals {
  calls: number;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  costUsd: number;
}

export function totalOf(records: UsageRecord[], prices: PriceTable): Totals {
  const t: Totals = { calls: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, costUsd: 0 };
  for (const r of records) {
    const price = prices.models[r.model];
    if (!price) throw new Error(`no price for ${r.model}`);
    t.calls += 1;
    t.promptTokens += r.promptTokens;
    t.cachedTokens += r.cachedTokens;
    t.completionTokens += r.completionTokens;
    t.costUsd += costOf({ promptTokens: r.promptTokens, completionTokens: r.completionTokens, cachedTokens: r.cachedTokens }, price);
  }
  return t;
}

export interface Score {
  correct: number;
  n: number;
  rate: number;
  ci: { low: number; high: number };
}

export function score(correct: number, n: number): Score {
  const ci = wilson(correct, n);
  if (!ci) throw new Error("no trials to score");
  return { correct, n, rate: correct / n, ci };
}

export const today = (): string => new Date().toISOString().slice(0, 10);

export function writeResult(name: string, data: unknown): string {
  mkdirSync(RESULTS, { recursive: true });
  const path = join(RESULTS, `${today()}-${name}.json`);
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  return path;
}

// BENCH_LIMIT=3 runs only the first three items, for a smoke run. A real run leaves it unset.
export function limited<T>(xs: T[]): T[] {
  const n = Number(process.env["BENCH_LIMIT"]);
  return Number.isInteger(n) && n > 0 ? xs.slice(0, n) : xs;
}
