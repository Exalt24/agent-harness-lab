import { join } from "node:path";
import { fitMessages } from "../src/context.ts";
import { summarizeOlder } from "../src/techniques/history.ts";
import type { Message } from "../src/model.ts";
import { buildHistory } from "./fixtures/history.ts";
import { sameValue } from "./fixtures/rng.ts";
import { CHEAP_MODEL, limited, makeBench, OPTIONS, RESULTS, score, today, totalOf, writeResult } from "./runtime.ts";

// Technique 2: shrinking a long history. Support desk logs of 30 tickets each get 12 questions
// about single tickets (4 early, 4 middle, 4 late in the log). Variants: the full log, trimmed to a
// token budget (oldest messages dropped), and a rolling summary of everything but the newest 12
// messages. The summary call is metered like any other call and its cost is part of that variant.

const TRIM_BUDGET = 1200;
const KEEP_LAST = 12;

export async function runTrimming(model = CHEAP_MODEL, seeds = [1]): Promise<string> {
  const ledgerPath = join(RESULTS, `${today()}-trimming-${seeds.join("-")}.ledger.jsonl`);
  const bench = makeBench(ledgerPath, 500);
  const trials: Record<string, unknown>[] = [];
  const sizes: Record<string, number[]> = { full: [], trim: [], summary: [] };
  for (const seed of seeds) {
    const h = buildHistory(seed);
    const trimmed = fitMessages(h.messages, TRIM_BUDGET);
    const sumClient = bench.client(model, "trimming-bench", `trimming/summary/s${seed}`);
    const summ = await summarizeOlder(sumClient, h.messages, KEEP_LAST, OPTIONS);
    const variants: Record<string, Message[]> = { full: h.messages, trim: trimmed.messages, summary: summ.messages };
    for (const q of limited(h.questions)) {
      for (const [name, base] of Object.entries(variants)) {
        const messages: Message[] = [...base, { role: "user", content: q.text }];
        const client = bench.client(model, "trimming-bench", `trimming/${name}/${q.id}`);
        const res = await client.chat(messages, [], OPTIONS);
        sizes[name]!.push(res.usage.promptTokens);
        trials.push({ variant: name, id: q.id, position: q.position, expected: q.expected, answer: res.message.trim().slice(0, 80), correct: sameValue(q.expected, res.message), usage: res.usage });
      }
      process.stdout.write(".");
    }
  }
  console.log();
  const rec = bench.ledger.records();
  const variants: Record<string, unknown> = {};
  for (const name of ["full", "trim", "summary"]) {
    // The summary variant also owns the three summary calls.
    const mine = rec.filter((r) => r.task.startsWith(`trimming/${name}/`));
    const own = trials.filter((t) => t["variant"] === name);
    const byPos: Record<string, unknown> = {};
    for (const p of ["early", "middle", "late"]) {
      const sub = own.filter((t) => t["position"] === p);
      byPos[p] = score(sub.filter((t) => t["correct"] === true).length, sub.length);
    }
    variants[name] = {
      totals: totalOf(mine, bench.prices),
      quality: score(own.filter((t) => t["correct"] === true).length, own.length),
      byPosition: byPos,
      meanPromptTokensPerQuestion: sizes[name]!.reduce((a, b) => a + b, 0) / sizes[name]!.length,
    };
  }
  return writeResult(`trimming-${seeds.join("-")}`, {
    technique: "history trimming and rolling summary",
    model,
    histories: seeds.length,
    questions: trials.length / 3,
    trimBudgetEstimateTokens: TRIM_BUDGET,
    summaryKeepsNewestMessages: KEEP_LAST,
    variants,
    trials,
  });
}
