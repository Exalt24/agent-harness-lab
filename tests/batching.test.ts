// LIFESPAN: permanent
import assert from "node:assert/strict";
import { test } from "node:test";
import { PacedClient } from "../bench/pacing.ts";
import { gapFor, scoreAnswers, scrub } from "../bench/batching.ts";
import { BATCH_LINES, BATCH_QUESTIONS, buildBatchSet } from "../bench/fixtures/batch_set.ts";
import { HANDBOOK_INSTRUCTIONS } from "../bench/fixtures/handbook.ts";
import { rng, shuffle } from "../bench/fixtures/rng.ts";
import { estimateTokens } from "../src/context.ts";
import { script, ScriptedModel } from "../src/model.ts";
import { batchMessages, parseBatch } from "../src/techniques/batch.ts";

const OPTS = { numCtx: 0, timeoutMs: 1000 };
const qs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `q${i + 1}`, text: `What is value ${i + 1}?` }));
const reply = (items: unknown[]) => JSON.stringify(items);

// ---- the request ---------------------------------------------------------------------------------

test("batch request: the handbook is in the request once, the questions are numbered from 1 in the user message", () => {
  const m = batchMessages("Answer from the handbook.", "HANDBOOK-BODY", qs(3));
  assert.equal(m.length, 2);
  assert.equal(m.map((x) => x.content).join("\n").split("HANDBOOK-BODY").length - 1, 1);
  assert.equal(m[0]!.role, "system");
  assert.equal(m[1]!.content, "1. What is value 1?\n2. What is value 2?\n3. What is value 3?");
  assert.throws(() => batchMessages("x", "y", []), RangeError);
});

test("batch request: one request is smaller than the questions sent one by one, and still larger than one question alone", () => {
  const set = buildBatchSet();
  const size = (m: { content: string }[]) => m.reduce((a, x) => a + estimateTokens(x.content), 0);
  const single = set.questions.map((q) => size([{ content: `${HANDBOOK_INSTRUCTIONS}\n\n${set.handbook}` }, { content: q.text }]));
  const batch = size(batchMessages(HANDBOOK_INSTRUCTIONS, set.handbook, set.questions));
  assert.ok(batch < single.reduce((a, b) => a + b, 0) / 2, `${batch} against ${single.join("+")}`);
  assert.ok(batch > single[0]!, "the batch is still larger than one question alone");
});

// ---- reading the reply ---------------------------------------------------------------------------

test("batch reply: answers land under the number the model wrote", () => {
  const p = parseBatch(reply([{ n: 1, answer: "7" }, { n: 2, answer: "12" }, { n: 3, answer: "30" }]), 3);
  assert.deepEqual([p.status, p.answers, p.stray, p.duplicates], ["ok", ["7", "12", "30"], [], []]);
});

test("batch reply: CLASS-TABLE items in any order land under their own number, never under their position", () => {
  const items = [1, 2, 3, 4, 5, 6].map((n) => ({ n, answer: String(n * 10) }));
  for (let seed = 1; seed <= 30; seed++) {
    const p = parseBatch(reply(shuffle(rng(seed), items)), 6);
    assert.deepEqual(p.answers, ["10", "20", "30", "40", "50", "60"], `seed ${seed}`);
  }
});

test("batch reply: a code fence or a sentence around the array does not matter, a number given as an answer is read as text", () => {
  const body = reply([{ n: 1, answer: 9 }, { n: 2, answer: "4" }]);
  for (const wrapped of [`\`\`\`json\n${body}\n\`\`\``, `Here are the answers: ${body} Hope that helps.`]) {
    assert.deepEqual(parseBatch(wrapped, 2).answers, ["9", "4"]);
  }
});

test("batch reply: a missing number leaves its question unanswered and the others stay", () => {
  const p = parseBatch(reply([{ n: 1, answer: "7" }, { n: 3, answer: "30" }]), 3);
  assert.deepEqual(p.answers, ["7", null, "30"]);
});

test("batch reply: a number outside the list is stray and takes nobody's place", () => {
  const p = parseBatch(reply([{ n: 0, answer: "1" }, { n: 4, answer: "2" }, { n: 1, answer: "7" }]), 3);
  assert.deepEqual(p.answers, ["7", null, null]);
  assert.deepEqual(p.stray, [0, 4]);
});

test("batch reply: a number answered twice leaves that question unanswered, however many times it repeats", () => {
  const p = parseBatch(reply([{ n: 1, answer: "7" }, { n: 1, answer: "8" }, { n: 1, answer: "9" }, { n: 2, answer: "5" }]), 2);
  assert.deepEqual(p.answers, [null, "5"]);
  assert.deepEqual(p.duplicates, [1]);
});

test("batch reply: an index that is not a whole number is not an index", () => {
  const p = parseBatch(reply([{ n: 2.5, answer: "x" }, { n: "1", answer: "y" }, { n: null, answer: "z" }, "text", 4, { answer: "w" }]), 3);
  assert.deepEqual(p.answers, [null, null, null]);
  assert.deepEqual([p.status, p.stray], ["ok", []]);
});

test("batch reply: text that is not an array spoils the whole batch, and a cut reply is not an array either", () => {
  assert.deepEqual(parseBatch("I cannot answer that.", 3).answers, [null, null, null]);
  assert.equal(parseBatch("I cannot answer that.", 3).status, "not-json");
  assert.equal(parseBatch('{"n": 1, "answer": "7"}', 3).status, "not-array");
  const cut = reply([{ n: 1, answer: "7" }, { n: 2, answer: "12" }]).slice(0, -8);
  const p = parseBatch(cut, 2);
  assert.equal(p.status, "not-json");
  assert.deepEqual(p.answers, [null, null], "one broken character loses the answers that were fine");
});

// ---- scoring -------------------------------------------------------------------------------------

test("score: a missing answer is wrong, a right value under the wrong number is wrong, the same value in another dress is right", () => {
  assert.deepEqual(scoreAnswers(["7", "12", "30"], ["7", null, "30 days"]), [true, false, true]);
  const shifted = parseBatch(reply([{ n: 2, answer: "7" }, { n: 3, answer: "12" }, { n: 4, answer: "30" }]), 3);
  assert.deepEqual(scoreAnswers(["7", "12", "30"], shifted.answers), [false, false, false]);
  assert.deepEqual(scoreAnswers(["7"], []), [false]);
});

// ---- the task set and the timer ------------------------------------------------------------------

test("batch set: rebuilds identically, holds 12 questions, and every one has exactly one clause that answers it", () => {
  const a = buildBatchSet();
  assert.deepEqual(a, buildBatchSet());
  assert.equal(a.questions.length, BATCH_QUESTIONS);
  assert.equal(new Set(a.questions.map((q) => q.id)).size, BATCH_QUESTIONS);
  assert.equal(a.handbook.split("\n").filter((l) => l.startsWith("Clause ")).length, BATCH_LINES * 5);
  for (const q of a.questions) {
    const m = /What is the (.+) in (\w+) for the (.+) product line\?/.exec(q.text)!;
    const hits = a.handbook.split("\n").filter((l) => l.includes(`For the ${m[3]} product line, the ${m[1]} is `));
    assert.equal(hits.length, 1, q.id);
    assert.match(hits[0]!, new RegExp(`is ${q.expected} ${m[2]}\\.`));
  }
});

test("run: a provider error is saved without the account's organization id, and the free tier gap depends on the provider", () => {
  const saved = scrub('HTTP 429: {"error":{"message":"Rate limit reached for model `m` in organization `org_01abc9xyz` on tokens per day"}}');
  assert.ok(!saved.includes("org_01abc9xyz"));
  assert.match(saved, /org_<id>/);
  assert.equal(scrub("x".repeat(1000)).length, 300);
  assert.ok(gapFor("gemini-2.5-flash-lite") < gapFor("openai/gpt-oss-20b"), "Gemini allows 15 requests a minute, Groq 8,000 tokens a minute");
});

test("pacing: the call time is the time of the call that succeeded, not the wait for the gap", async () => {
  const clock = [1000, 1450];
  const sleeps: number[] = [];
  const paced = new PacedClient(new ScriptedModel([script.text("ok")]), { gapMs: 5000, sleepFn: async (ms) => void sleeps.push(ms), nowFn: () => clock.shift()! });
  await paced.chat([], [], OPTS);
  assert.equal(paced.lastCallMs, 450);
});
