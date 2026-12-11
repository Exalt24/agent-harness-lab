// LIFESPAN: permanent
// Usage:
//   GROQ_API_KEY=... node eval/judge_run.ts <report.json> --model openai/gpt-oss-120b [--base-url https://api.groq.com/openai/v1] [--key-env GROQ_API_KEY] [--out file.json]
// Judges every saved final answer that has a rule verdict and prints how often the judge agrees with the rule check.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { OpenAICompatClient } from "../src/openai_compat.ts";
import { agreement, judgeTrials } from "./judge.ts";
import type { JudgeTrial } from "./judge.ts";

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const file = args[0] && !args[0].startsWith("--") ? args[0] : undefined;
const model = flag("--model");
if (!file || !model) {
  console.error("usage: node eval/judge_run.ts <report.json> --model <name> [--base-url url] [--key-env NAME] [--out file.json]");
  process.exit(64);
}
const keyEnv = flag("--key-env") ?? "GROQ_API_KEY";
const apiKey = process.env[keyEnv];
if (!apiKey) {
  console.error(`set ${keyEnv} first`);
  process.exit(64);
}
const baseUrl = flag("--base-url") ?? "https://api.groq.com/openai/v1";
const trials = (JSON.parse(readFileSync(resolve(file), "utf8")) as { trials: JudgeTrial[] }).trials;
const client = new OpenAICompatClient(model, { apiKey, baseUrl, reasoningEffort: "low", maxCompletionTokens: 1024 });

const run = await judgeTrials(client, trials);
const a = agreement(run.items);
const pct = (x: number | null): string => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
console.log(`judge ${model}: ${run.calls} calls for ${run.items.length} compared trials (${run.skippedNoRuleVerdict} without a rule verdict on the answer, ${run.unparsed} unparsed, ${run.errors} errors)`);
console.log(`agreement ${pct(a.agreement)}, Cohen's kappa ${a.kappa === null ? "undefined (one answer throughout)" : a.kappa.toFixed(2)}, rule right and judge not ${a.ruleCorrectJudgeNot}, judge right and rule not ${a.judgeCorrectRuleNot}`);
const out = flag("--out");
if (out) writeFileSync(resolve(out), JSON.stringify({ model, baseUrl, report: file, summary: a, run }, null, 2) + "\n");
