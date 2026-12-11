// LIFESPAN: permanent
// A model judge for the final answers an eval run saved, and how often it agrees with the rule check.
// The rule check in cases.ts is a regular expression on the figure. A judge reads the same answer in
// plain language, so a case where the two disagree is a case where one of them is wrong, and that is
// worth reading. Only the answer part is compared: a trial that failed because a required tool was
// never called has no rule verdict on its answer and is left out, and so are errors.
import { ModelError } from "../src/model.ts";
import type { Message, ModelClient } from "../src/model.ts";
import { cohenKappa } from "./stats.ts";

export interface JudgeCase {
  question: string;
  expected: string;
}

// Kept beside the cases on purpose; tests/judge.test.ts fails if a prompt here drifts from cases.ts.
export const JUDGE_CASES: Record<string, JudgeCase> = {
  arithmetic: { question: "What is 17 * 23 + 4?", expected: "395" },
  lookup: { question: "Which port does the relay service listen on?", expected: "8472" },
  "two-step": { question: "How many requests per day does the standard plan allow? Give me that number times 7.", expected: "840" },
  "cut-result": { question: "Look up the big report and tell me the sensor reading on its last line.", expected: "17" },
};

export interface JudgeTrial {
  case: string;
  config: string;
  trial: number;
  outcome: string;
  reason: string;
  answer: string;
}

// The rule check's verdict on the answer alone. A pass means the tools and the answer were right. A
// fail with this reason means the tools were right and the answer was not. Any other fail or an error
// never reached the answer check, so there is nothing to compare.
export function ruleAnswerCorrect(t: JudgeTrial): boolean | null {
  if (t.outcome === "pass") return true;
  if (t.outcome === "fail" && t.reason.startsWith("answer does not contain")) return false;
  return null;
}

export function judgeMessages(c: JudgeCase, answer: string): Message[] {
  return [
    {
      role: "system",
      // COPY-OK: a prompt for the judge model, never shown on a screen
      content: "You grade one answer against a reference figure. Reply with the single word PASS or FAIL first, then one short reason.",
    },
    {
      role: "user",
      // COPY-OK: a prompt for the judge model, never shown on a screen
      content: `Question: ${c.question}\nReference figure: ${c.expected}\nAnswer given: ${answer}\n\n${RUBRIC}`,
    },
  ];
}

// COPY-OK: a prompt for the judge model, never shown on a screen
const RUBRIC = "PASS only if the answer gives the reference figure as its answer to the question. A different figure, or the reference figure inside a larger number, is FAIL.";

// Strict on purpose: the first word must be PASS or FAIL. "PASSED", "Pass-ish" or a reply that opens
// with an explanation is unparsed and is counted, never guessed at.
export function parseVerdict(text: string): boolean | null {
  const first = /^\s*[*_`"']*([A-Za-z]+)/.exec(text)?.[1]?.toUpperCase();
  if (first === "PASS") return true;
  if (first === "FAIL") return false;
  return null;
}

export interface JudgedItem {
  case: string;
  config: string;
  trial: number;
  rule: boolean;
  judge: boolean;
}

export interface JudgeRun {
  items: JudgedItem[];
  skippedNoRuleVerdict: number;
  unparsed: number;
  errors: number;
  calls: number;
}

export interface JudgeOptions {
  timeoutMs?: number;
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
}

type Judged = { kind: "verdict"; pass: boolean } | { kind: "unparsed" } | { kind: "error" };

async function judgeOne(client: ModelClient, c: JudgeCase, answer: string, opts: JudgeOptions, counter: { calls: number }): Promise<Judged> {
  const retries = opts.retries ?? 2;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    counter.calls++;
    try {
      const r = await client.chat(judgeMessages(c, answer), [], { temperature: 0, numCtx: 0, timeoutMs: opts.timeoutMs ?? 60_000 });
      const v = parseVerdict(r.message);
      return v === null ? { kind: "unparsed" } : { kind: "verdict", pass: v };
    } catch (e) {
      const again = e instanceof ModelError && (e.kind === "timeout" || e.kind === "transport" || (e.kind === "http" && (e.status === 429 || (e.status ?? 0) >= 500)));
      if (!again || attempt >= retries) return { kind: "error" };
      await sleep(1000 * 2 ** attempt);
    }
  }
}

// Each distinct (case, answer text) is judged once and the verdict is reused for every trial that
// gave the same words.
export async function judgeTrials(client: ModelClient, trials: JudgeTrial[], opts: JudgeOptions = {}): Promise<JudgeRun> {
  const run: JudgeRun = { items: [], skippedNoRuleVerdict: 0, unparsed: 0, errors: 0, calls: 0 };
  const counter = { calls: 0 };
  const cache = new Map<string, Judged>();
  for (const t of trials) {
    const rule = ruleAnswerCorrect(t);
    const c = JUDGE_CASES[t.case];
    if (rule === null || !c) {
      run.skippedNoRuleVerdict++;
      continue;
    }
    const key = `${t.case}\u0000${t.answer}`;
    let j = cache.get(key);
    if (!j) {
      j = await judgeOne(client, c, t.answer, opts, counter);
      cache.set(key, j);
    }
    if (j.kind === "unparsed") run.unparsed++;
    else if (j.kind === "error") run.errors++;
    else run.items.push({ case: t.case, config: t.config, trial: t.trial, rule, judge: j.pass });
  }
  run.calls = counter.calls;
  return run;
}

export interface Agreement {
  n: number;
  agreement: number | null;
  kappa: number | null;
  ruleCorrectJudgeNot: number;
  judgeCorrectRuleNot: number;
}

export function agreement(items: JudgedItem[]): Agreement {
  const rule = items.map((i) => i.rule);
  const judge = items.map((i) => i.judge);
  const same = items.filter((i) => i.rule === i.judge).length;
  return {
    n: items.length,
    agreement: items.length ? same / items.length : null,
    kappa: cohenKappa(rule, judge),
    ruleCorrectJudgeNot: items.filter((i) => i.rule && !i.judge).length,
    judgeCorrectRuleNot: items.filter((i) => !i.rule && i.judge).length,
  };
}
