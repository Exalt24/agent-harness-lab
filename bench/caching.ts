import { join } from "node:path";
import { layoutNaive, layoutStablePrefix, prefixStability } from "../src/techniques/layout.ts";
import type { Message } from "../src/model.ts";
import { buildHandbook, HANDBOOK_INSTRUCTIONS, volatileHeader } from "./fixtures/handbook.ts";
import { sameValue } from "./fixtures/rng.ts";
import { limited, makeBench, OPTIONS, RESULTS, score, today, totalOf, writeResult } from "./runtime.ts";

// Technique 1: prompt layout for provider side caching. The same questions go to the same model
// twice, once with the per request header in FRONT of the handbook (the common mistake) and once
// with the handbook first and the header in the user message. Requests alternate between the two
// layouts so provider load drifts the same way for both. The result file is rewritten after every
// model, and a model that fails part way is recorded with its error, so a quota error on one model
// never throws away what another model already measured.

export interface CachingOptions {
  models: string[];
  pairs: number;
  // How many of the 36 product lines the handbook covers. 36 is about 8,000 tokens, 16 about 3,500.
  lines: number;
  tag: string;
}

export async function runCaching(opts: CachingOptions): Promise<string> {
  const book = buildHandbook(11, 30, opts.lines);
  const questions = limited(book.questions.slice(0, opts.pairs));
  const ledgerPath = join(RESULTS, `${today()}-caching-${opts.tag}.ledger.jsonl`);
  const bench = makeBench(ledgerPath, 1500);
  const out: Record<string, unknown>[] = [];
  const save = (): string => writeResult(`caching-${opts.tag}`, { technique: "prompt layout for provider caching", handbookLines: opts.lines, questions: questions.length, runs: out });
  for (const model of opts.models) {
    const requests: Record<"naive" | "stable", Message[][]> = { naive: [], stable: [] };
    const trials: Record<string, unknown>[] = [];
    const hits = { naive: 0, stable: 0 };
    let error: string | null = null;
    try {
      for (const [i, q] of questions.entries()) {
        for (const layout of ["naive", "stable"] as const) {
          const parts = { instructions: HANDBOOK_INSTRUCTIONS, stableContext: book.text, volatile: volatileHeader(i, new Date()), question: q.text };
          const messages = layout === "naive" ? layoutNaive(parts) : layoutStablePrefix(parts);
          requests[layout].push(messages);
          const client = bench.client(model, "caching-bench", `caching/${model}:${layout}/${q.id}`);
          const res = await client.chat(messages, [], OPTIONS);
          if ((res.usage.cachedTokens ?? 0) > 0) hits[layout] += 1;
          trials.push({ layout, id: q.id, expected: q.expected, answer: res.message.trim().slice(0, 80), correct: sameValue(q.expected, res.message), usage: res.usage });
        }
        process.stdout.write(".");
      }
    } catch (err) {
      error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      console.log(`\n${model} stopped: ${error}`);
    }
    console.log();
    const rec = bench.ledger.records().filter((r) => r.model === model);
    const variants: Record<string, unknown> = {};
    for (const layout of ["naive", "stable"] as const) {
      const mine = rec.filter((r) => r.task.startsWith(`caching/${model}:${layout}/`));
      const own = trials.filter((t) => t["layout"] === layout);
      variants[layout] = {
        totals: totalOf(mine, bench.prices),
        quality: own.length > 0 ? score(own.filter((t) => t["correct"] === true).length, own.length) : null,
        callsWithCachedTokens: hits[layout],
        offlinePrefixStability: requests[layout].length > 1 ? prefixStability(requests[layout]) : null,
      };
    }
    out.push({ model, complete: error === null, error, variants, trials });
    save();
  }
  return save();
}
