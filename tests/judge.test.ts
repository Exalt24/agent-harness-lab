import assert from "node:assert/strict";
import test from "node:test";
import { CASES } from "../eval/cases.ts";
import { JUDGE_CASES, agreement, judgeMessages, judgeTrials, parseVerdict, ruleAnswerCorrect } from "../eval/judge.ts";
import type { JudgeTrial } from "../eval/judge.ts";
import { ModelError } from "../src/model.ts";
import type { ChatOptions, ChatResult, Message, ModelClient } from "../src/model.ts";

const near = (x: number, y: number, eps = 1e-9): void => assert.ok(Math.abs(x - y) < eps, `${x} is not within ${eps} of ${y}`);

function reply(message: string): ChatResult {
  return { message, toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 }, finishReason: "stop" };
}

// A judge that answers from a function of the user message and counts its calls.
function fakeJudge(decide: (user: string, call: number) => string | Error): ModelClient & { calls: number; seen: Message[][] } {
  const c = {
    calls: 0,
    seen: [] as Message[][],
    async chat(messages: Message[], _tools: unknown[], _options: ChatOptions): Promise<ChatResult> {
      c.calls++;
      c.seen.push(messages);
      const out = decide(messages[1]?.content ?? "", c.calls);
      if (out instanceof Error) throw out;
      return reply(out);
    },
  };
  return c as unknown as ModelClient & { calls: number; seen: Message[][] };
}

function trial(over: Partial<JudgeTrial>): JudgeTrial {
  return { case: "arithmetic", config: "c", trial: 0, outcome: "pass", reason: "ok", answer: "The result is 395.", ...over };
}

test("the judge's questions are the eval's prompts, so the two cannot drift apart", () => {
  for (const c of CASES) assert.equal(JUDGE_CASES[c.id]?.question, c.prompt, c.id);
  assert.equal(Object.keys(JUDGE_CASES).length, CASES.length);
});

test("parseVerdict: the first word decides, and anything else is unparsed", () => {
  assert.equal(parseVerdict("PASS the figure matches"), true);
  assert.equal(parseVerdict("  fail: it says 8400"), false);
  assert.equal(parseVerdict("**PASS**"), true);
  assert.equal(parseVerdict("PASSED"), null);
  assert.equal(parseVerdict("The answer is a PASS"), null);
  assert.equal(parseVerdict(""), null);
  assert.equal(parseVerdict("\"FAIL\" because"), false);
});

test("ruleAnswerCorrect: a pass is right, a wrong figure is wrong, a missing tool call or an error has no verdict", () => {
  assert.equal(ruleAnswerCorrect(trial({})), true);
  assert.equal(ruleAnswerCorrect(trial({ outcome: "fail", reason: "answer does not contain 395" })), false);
  assert.equal(ruleAnswerCorrect(trial({ outcome: "fail", reason: "did not call calculator" })), null);
  assert.equal(ruleAnswerCorrect(trial({ outcome: "error", reason: "http: 500" })), null);
});

test("the judge prompt carries the question, the reference figure and the answer, and never the rule's verdict", () => {
  const m = judgeMessages(JUDGE_CASES["two-step"]!, "That is 8400 a week.");
  const text = m.map((x) => x.content).join("\n");
  assert.match(text, /times 7/);
  assert.match(text, /Reference figure: 840/);
  assert.match(text, /That is 8400 a week\./);
  assert.doesNotMatch(text, /answer does not contain/);
});

test("judgeTrials: one call per distinct case and answer, and the verdict is reused", async () => {
  const j = fakeJudge(() => "PASS ok");
  const trials = [trial({ trial: 0 }), trial({ trial: 1 }), trial({ trial: 2, answer: "395" }), trial({ trial: 3, case: "lookup", answer: "Port 8472." })];
  const run = await judgeTrials(j, trials);
  assert.equal(j.calls, 3);
  assert.equal(run.calls, 3);
  assert.equal(run.items.length, 4);
});

test("judgeTrials: trials with no rule verdict are skipped and counted, never sent to the judge", async () => {
  const j = fakeJudge(() => "PASS");
  const run = await judgeTrials(j, [trial({ outcome: "fail", reason: "did not call calculator" }), trial({ outcome: "error", reason: "x" }), trial({})]);
  assert.equal(run.skippedNoRuleVerdict, 2);
  assert.equal(run.items.length, 1);
  assert.equal(j.calls, 1);
});

test("judgeTrials: an unparsed reply and a failing call are counted and kept out of the comparison", async () => {
  const j = fakeJudge((user) => (user.includes("17 * 23") ? "I think so" : new ModelError("http", "HTTP 400", 400)));
  const run = await judgeTrials(j, [trial({}), trial({ case: "lookup", answer: "Port 8472." })]);
  assert.equal(run.unparsed, 1);
  assert.equal(run.errors, 1);
  assert.equal(run.items.length, 0);
});

test("judgeTrials: a 429 is retried with a growing wait, a 400 is not", async () => {
  const waits: number[] = [];
  const j429 = fakeJudge((_u, call) => (call < 3 ? new ModelError("http", "HTTP 429", 429) : "PASS"));
  const ok = await judgeTrials(j429, [trial({})], { sleep: async (ms) => void waits.push(ms) });
  assert.equal(ok.items.length, 1);
  assert.deepEqual(waits, [1000, 2000]);
  const j400 = fakeJudge(() => new ModelError("http", "HTTP 400", 400));
  const bad = await judgeTrials(j400, [trial({})], { sleep: async () => {} });
  assert.equal(j400.calls, 1);
  assert.equal(bad.errors, 1);
});

test("agreement: hand computed raw agreement, kappa and the two kinds of disagreement", () => {
  const items = [
    { case: "a", config: "c", trial: 0, rule: true, judge: true },
    { case: "a", config: "c", trial: 1, rule: true, judge: true },
    { case: "a", config: "c", trial: 2, rule: false, judge: false },
    { case: "a", config: "c", trial: 3, rule: true, judge: false },
  ];
  const a = agreement(items);
  assert.equal(a.n, 4);
  near(a.agreement!, 0.75);
  // rule yes 3 of 4, judge yes 2 of 4: chance 0.75*0.5 + 0.25*0.5 = 0.5, so (0.75 - 0.5) / 0.5
  near(a.kappa!, 0.5);
  assert.equal(a.ruleCorrectJudgeNot, 1);
  assert.equal(a.judgeCorrectRuleNot, 0);
  assert.equal(agreement([]).agreement, null);
});
