// LIFESPAN: permanent
import assert from "node:assert/strict";
import { test } from "node:test";
import { ScriptedModel, script } from "../src/model.ts";
import type { Message } from "../src/model.ts";
import { SUMMARY_PREFIX, summarizeOlder, trimHistory } from "../src/techniques/history.ts";
import { layoutNaive, layoutStablePrefix, prefixStability } from "../src/techniques/layout.ts";
import { COMPLEX_LENGTH, ESCALATE_TOKEN, escalationReason, looksComplex, routeTask } from "../src/techniques/router.ts";

const OPTS = { numCtx: 0, timeoutMs: 1000 };

// ---- layout -------------------------------------------------------------------------------------

const parts = (i: number) => ({ instructions: "Answer from the handbook.", stableContext: "H".repeat(4000), volatile: `Request ${i} at 2026-11-27T10:0${i}:00Z`, question: `Question number ${i}?` });

test("layout: the stable prefix layout keeps almost the whole prompt identical from request to request", () => {
  const reqs = [1, 2, 3, 4].map((i) => layoutStablePrefix(parts(i)));
  assert.ok(prefixStability(reqs) > 0.95, `stability ${prefixStability(reqs)}`);
});

test("layout: the naive layout puts the changing header first, so almost nothing is shared", () => {
  const reqs = [1, 2, 3, 4].map((i) => layoutNaive(parts(i)));
  assert.ok(prefixStability(reqs) < 0.05, `stability ${prefixStability(reqs)}`);
});

test("layout: both layouts carry the same words, only the order differs", () => {
  const words = (m: Message[]) => m.map((x) => x.content).join(" ").split(/\s+/).sort();
  assert.deepEqual(words(layoutNaive(parts(1))), words(layoutStablePrefix(parts(1))));
});

test("layout: identical requests are perfectly stable, and one request cannot be measured", () => {
  const r = layoutStablePrefix(parts(1));
  assert.equal(prefixStability([r, r]), 1);
  assert.throws(() => prefixStability([r]), RangeError);
});

// ---- history ------------------------------------------------------------------------------------

function log(tickets: number): Message[] {
  const m: Message[] = [{ role: "system", content: "desk" }];
  for (let i = 1; i <= tickets; i++) {
    m.push({ role: "user", content: `Ticket T-${i} customer wrote about order ${10000 + i} and wants a refund today please` });
    m.push({ role: "assistant", content: `Logged T-${i}. Refund of ${i} dollars approved for order ${10000 + i}.` });
  }
  return m;
}

test("summary: the older part becomes one summary message, the newest messages stay word for word", async () => {
  const model = new ScriptedModel([script.text("T-1 order 10001 refund 1; T-2 order 10002 refund 2", { usage: { promptTokens: 50, completionTokens: 20 } })]);
  const messages = log(6);
  const r = await summarizeOlder(model, messages, 4, OPTS);
  assert.equal(model.calls.length, 1);
  assert.deepEqual(r.messages.slice(-4), messages.slice(-4), "newest four messages untouched");
  assert.equal(r.messages[0]!.role, "system");
  assert.ok(r.messages[1]!.content.startsWith(SUMMARY_PREFIX));
  assert.match(r.messages[1]!.content, /order 10001/);
  assert.equal(r.summarized, 8, "ticket 1 to 4, two messages each");
  assert.equal(r.summaryTokens, 20);
  assert.equal(r.messages.length, 1 + 2 + 4);
});

test("summary: the transcript sent to the model holds the older messages and none of the kept ones", async () => {
  const model = new ScriptedModel([script.text("summary")]);
  await summarizeOlder(model, log(6), 4, OPTS);
  const sent = model.calls[0]!.messages.map((m) => m.content).join("\n");
  assert.match(sent, /T-1\b/);
  assert.match(sent, /T-4\b/);
  assert.ok(!/T-5\b/.test(sent) && !/T-6\b/.test(sent), "kept tickets are not summarised");
});

test("summary: the cut lands on a user message, so the kept part never starts with an orphan reply", async () => {
  const model = new ScriptedModel([script.text("summary")]);
  const messages = log(6);
  // keepLast 5 would cut between a ticket and its reply; it moves forward to the next ticket.
  const r = await summarizeOlder(model, messages, 5, OPTS);
  assert.equal(r.messages[3]!.role, "user");
  assert.deepEqual(r.messages.slice(3), messages.slice(-4));
});

test("summary: nothing older than the kept window means no model call and the same messages back", async () => {
  const model = new ScriptedModel([]);
  const messages = log(2);
  const r = await summarizeOlder(model, messages, 10, OPTS);
  assert.equal(model.calls.length, 0);
  assert.equal(r.messages, messages);
  assert.equal(r.summarized, 0);
});

test("summary: an empty summary fails loudly and does not drop the history", async () => {
  await assert.rejects(summarizeOlder(new ScriptedModel([script.text("   ")]), log(6), 4, OPTS), /returned nothing/);
  await assert.rejects(summarizeOlder(new ScriptedModel([]), log(3), -1, OPTS), RangeError);
});

test("trim: keeps the system prompt and the first question and notes what was dropped", () => {
  const messages = log(30);
  const r = trimHistory(messages, 600);
  assert.ok(r.dropped > 0);
  assert.deepEqual(r.messages.slice(0, 2), messages.slice(0, 2));
  assert.match(r.messages[2]!.content, /context trimmed/);
  assert.deepEqual(r.messages.at(-1), messages.at(-1), "the newest message survives");
  assert.equal(trimHistory(messages, 1_000_000).dropped, 0);
});

// ---- router -------------------------------------------------------------------------------------

test("classifier: long prompts and rule or constraint words count as complex, short plain ones do not", () => {
  assert.equal(looksComplex("Which category fits: billing, shipping? Reply with one word."), false);
  assert.equal(looksComplex("x".repeat(COMPLEX_LENGTH + 1)), true);
  assert.equal(looksComplex("x".repeat(COMPLEX_LENGTH)), false);
  assert.equal(looksComplex("These clues are all true: Rosa is in seat 2."), true);
  assert.equal(looksComplex("Task B can only start after A finishes."), true);
});

test("escalation rule: a good answer passes, ESCALATE, an empty answer and a wrong shape do not", () => {
  const money = /^\$?\d+\.\d\d$/;
  assert.equal(escalationReason("31.83", money), null);
  assert.equal(escalationReason("  $31.83 ", money), null);
  assert.match(escalationReason(ESCALATE_TOKEN, money)!, /escalate/);
  assert.match(escalationReason("escalate, I am unsure", money)!, /escalate/);
  assert.match(escalationReason("", money)!, /empty/);
  assert.match(escalationReason("about thirty dollars", money)!, /shape/);
});

const task = { id: "t", prompt: "Which category fits? Reply with one word.", format: /^(billing|shipping)$/i };

function tiers(cheapSteps: Parameters<typeof script.text>[0][], premiumSteps: Parameters<typeof script.text>[0][]) {
  const cheap = new ScriptedModel(cheapSteps.map((s) => script.text(s, { usage: { promptTokens: 10, completionTokens: 1 } })));
  const premium = new ScriptedModel(premiumSteps.map((s) => script.text(s, { usage: { promptTokens: 100, completionTokens: 5 } })));
  return { cheap, premium, deps: { cheap, premium, options: OPTS, system: "sys", useClassifier: false } };
}

test("route: a cheap answer in the right shape is accepted and the premium model is never called", async () => {
  const t = tiers(["billing"], []);
  const o = await routeTask(task, t.deps);
  assert.deepEqual([o.answer, o.tier, o.escalated], ["billing", "cheap", false]);
  assert.equal(t.premium.calls.length, 0);
  assert.equal(o.usage.length, 1);
});

test("route: ESCALATE sends the same prompt to the premium model and both calls are in the usage", async () => {
  const t = tiers([ESCALATE_TOKEN], ["shipping"]);
  const o = await routeTask(task, t.deps);
  assert.deepEqual([o.answer, o.tier, o.escalated], ["shipping", "premium", true]);
  assert.equal(o.usage.length, 2, "the cheap attempt is paid for too");
  assert.equal(t.premium.calls[0]!.messages.at(-1)!.content, task.prompt);
});

test("route: a cheap answer in the wrong shape escalates", async () => {
  const t = tiers(["I think it is probably about billing"], ["billing"]);
  const o = await routeTask(task, t.deps);
  assert.equal(o.escalated, true);
  assert.match(o.reason!, /shape/);
});

test("route: the cheap model is told it may answer ESCALATE, the premium model is not", async () => {
  const t = tiers([ESCALATE_TOKEN], ["billing"]);
  await routeTask(task, t.deps);
  assert.match(t.cheap.calls[0]!.messages[0]!.content, new RegExp(ESCALATE_TOKEN));
  assert.ok(!t.premium.calls[0]!.messages[0]!.content.includes(ESCALATE_TOKEN));
});

test("route: with the classifier on, a complex prompt goes straight to premium and the cheap model is not called", async () => {
  const t = tiers([], ["billing"]);
  const complex = { ...task, prompt: `${task.prompt} These clues are all true.` };
  const o = await routeTask(complex, { ...t.deps, useClassifier: true });
  assert.deepEqual([o.tier, o.escalated], ["premium", false]);
  assert.equal(t.cheap.calls.length, 0);
});

test("route: with the classifier off, the same complex prompt still tries the cheap model first", async () => {
  const t = tiers(["billing"], []);
  const complex = { ...task, prompt: `${task.prompt} These clues are all true.` };
  const o = await routeTask(complex, t.deps);
  assert.equal(o.tier, "cheap");
  assert.equal(t.premium.calls.length, 0);
});
