import { join } from "node:path";
import { batchMessages, parseBatch } from "../src/techniques/batch.ts";
import type { ParsedBatch } from "../src/techniques/batch.ts";
import { buildBatchSet, BATCH_LINES } from "./fixtures/batch_set.ts";
import { HANDBOOK_INSTRUCTIONS } from "./fixtures/handbook.ts";
import { sameValue } from "./fixtures/rng.ts";
import { CHEAP_MODEL, limited, makeBench, OPTIONS, RESULTS, score, today, totalOf, writeResult } from "./runtime.ts";

// Technique 4: batching. The same questions about the same handbook are answered two ways:
// one request per question, each carrying the handbook, and one request that carries the handbook
// once and asks for a numbered list of answers. Both run at temperature 0 on the same model. The
// single request calls come first and the batch last, and the result file is rewritten after each
// arm, so a quota error in the batch never throws away the single request numbers.

// A question counts as right only when the reply gave an answer under ITS number and the value is the
// expected one. A missing number, a wrong number and a second answer for one number are all wrong.
export function scoreAnswers(expected: string[], answers: (string | null)[]): boolean[] {
  return expected.map((e, i) => {
    const a = answers[i];
    return a !== null && a !== undefined && sameValue(e, a);
  });
}

// The gap between calls keeps a free tier limit. Groq allows 8,000 tokens a minute and each single request is about 3,500, so one call
// every 30 seconds. The Gemini free tier allows 15 requests a minute, so one every 6 seconds.
// An error line is saved in the result file, and a provider's quota error names the account's organization id, which stays out of the repository.
export const scrub = (message: string): string => message.replace(/org_[a-z0-9]+/g, "org_<id>").slice(0, 300);

export const gapFor =(model: string): number => (model.startsWith("gemini") ? 6_000 : 30_000);

export async function runBatching(model = CHEAP_MODEL, tag = "run"): Promise<string> {
  const set = buildBatchSet();
  const questions = limited(set.questions);
  const expected = questions.map((q) => q.expected);
  const bench = makeBench(join(RESULTS, `${today()}-batching-${tag}.ledger.jsonl`), gapFor(model));
  const trials: Record<string, unknown>[] = [];
  const variants: Record<string, unknown> = {};
  let error: string | null = null;
  let partial: string | null = null;
  const save = (): string =>
    writeResult(`batching-${tag}`, {
      technique: "batching several questions into one request",
      model,
      handbookLines: BATCH_LINES,
      questions: questions.length,
      temperature: 0,
      complete: error === null,
      partial,
      error,
      variants,
      trials,
    });

  // Arm 1: one request per question, the handbook in every request.
  const singleMs: number[] = [];
  const singleAnswers: string[] = [];
  try {
    for (const q of questions) {
      const client = bench.client(model, "batching-bench", `batching/single/${q.id}`);
      const res = await client.chat(
        [
          { role: "system", content: `${HANDBOOK_INSTRUCTIONS}\n\n${set.handbook}` },
          { role: "user", content: q.text },
        ],
        [],
        OPTIONS,
      );
      singleMs.push(bench.lastCallMs(model));
      singleAnswers.push(res.message.trim());
      trials.push({ variant: "single", id: q.id, expected: q.expected, answer: res.message.trim().slice(0, 80), correct: sameValue(q.expected, res.message), usage: res.usage });
      process.stdout.write(".");
    }
  } catch (err) {
    error = scrub(err instanceof Error ? err.message : String(err));
    partial = `single: stopped after ${singleAnswers.length} of ${questions.length} questions`;
    console.log(`\nsingle requests stopped: ${error}`);
  }
  console.log();
  const singleRows = bench.ledger.records().filter((r) => r.task.startsWith("batching/single/"));
  if (singleAnswers.length > 0) {
    const right = trials.filter((t) => t["variant"] === "single" && t["correct"] === true).length;
    variants["single"] = {
      totals: totalOf(singleRows, bench.prices),
      quality: score(right, singleAnswers.length),
      latencyMs: { sumOfCalls: singleMs.reduce((a, b) => a + b, 0), slowestCall: Math.max(...singleMs), calls: singleMs.length },
    };
  }
  save();

  // Arm 2: one request with every question, answers matched by number.
  if (error === null) {
    try {
      const client = bench.client(model, "batching-bench", "batching/batch/all");
      const res = await client.chat(batchMessages(HANDBOOK_INSTRUCTIONS, set.handbook, questions), [], OPTIONS);
      const parsed: ParsedBatch = parseBatch(res.message, questions.length);
      const correct = scoreAnswers(expected, parsed.answers);
      for (const [i, q] of questions.entries()) {
        trials.push({ variant: "batch", id: q.id, expected: q.expected, answer: (parsed.answers[i] ?? "").slice(0, 80), answered: parsed.answers[i] !== null, correct: correct[i] });
      }
      const rows = bench.ledger.records().filter((r) => r.task.startsWith("batching/batch/"));
      variants["batch"] = {
        totals: totalOf(rows, bench.prices),
        quality: score(correct.filter(Boolean).length, questions.length),
        finishReason: res.finishReason,
        replyStatus: parsed.status,
        unanswered: parsed.answers.flatMap((a, i) => (a === null ? [i + 1] : [])),
        stray: parsed.stray,
        duplicates: parsed.duplicates,
        latencyMs: { sumOfCalls: bench.lastCallMs(model), slowestCall: bench.lastCallMs(model), calls: 1 },
        rawReply: res.message.slice(0, 1500),
      };
    } catch (err) {
      error = scrub(err instanceof Error ? err.message : String(err));
      partial = "batch: the request failed, so the batch row is missing";
      console.log(`batch request stopped: ${error}`);
    }
  }
  return save();
}
