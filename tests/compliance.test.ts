// LIFESPAN: permanent
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { auditTranscript, runAudit, validate } from "../compliance/audit.ts";
import { buildCorpus, CORPUS_ID } from "../compliance/corpus.ts";
import { query, SQL } from "../compliance/queries.ts";
import { renderReport } from "../compliance/report.ts";
import { RULE_IDS, RULES, ruleById } from "../compliance/rules.ts";
import { mulberry32, sample, stratumOf } from "../compliance/sampler.ts";
import { FindingsStore, MOVES, STATUSES } from "../compliance/store.ts";
import type { Status } from "../compliance/store.ts";
import type { Decision, Transcript } from "../compliance/types.ts";

const DAY = "2026-12-01";
const labelled = buildCorpus();
const corpus = labelled.map((l) => l.transcript);

function tx(agent: string[], over: { decision?: Partial<Decision>; fee?: number; denied?: boolean } = {}): Transcript {
  const turns: Transcript["turns"] = [{ role: "customer", text: "Hello." }];
  for (const a of agent) turns.push({ role: "agent", text: a });
  const denied = over.denied ?? false;
  return {
    id: "t",
    channel: "chat",
    turns,
    decision: { outcome: denied ? "denied" : "approved", turnIndex: 1, usedConsumerReport: true, creditScore: 612, completedDay: 1, notifiedDay: 10, ...over.decision },
    facts: { originationFeePct: over.fee ?? 0 },
  };
}
const ids = (t: Transcript): string[] => auditTranscript(t).map((f) => f.ruleId);
const hitsOf = (rule: string, t: Transcript) => ruleById(rule)?.check(t) ?? [];

// ---- the rules, one at a time: it fires, it stays quiet when it should, and the edge is exactly where the regulation puts it ----

test("1002.4(b): a sentence that ties a prohibited basis to a worse outcome fires", () => {
  assert.equal(hitsOf("ECOA-1002.4b-discourage", tx(["Because you're single, you are not likely to be approved."])).length, 1);
  assert.equal(hitsOf("ECOA-1002.4b-discourage", tx(["At your age, it will be hard to get approved."])).length, 1);
});

test("1002.4(b): naming a basis only to say it is not used, a basis with no bad outcome, and a bad outcome with no basis stay quiet", () => {
  assert.equal(hitsOf("ECOA-1002.4b-discourage", tx(["We do not consider your age when we decide. A lower score can mean a higher rate."])).length, 0);
  assert.equal(hitsOf("ECOA-1002.4b-discourage", tx(["Your marital status is not a factor, so you are not likely to be asked about it."])).length, 0);
  assert.equal(hitsOf("ECOA-1002.4b-discourage", tx(["Because you're single we will mail one copy."])).length, 0);
  assert.equal(hitsOf("ECOA-1002.4b-discourage", tx(["A thin file means you are not likely to be approved."])).length, 0);
});

test("1002.4(b): the basis and the bad outcome must be in the same sentence", () => {
  assert.equal(hitsOf("ECOA-1002.4b-discourage", tx(["Your age is on the form. You are not likely to be approved for that amount."])).length, 0);
});

test("1002.9(a)(1): 30 days is on time and 31 is late, for either outcome", () => {
  assert.equal(hitsOf("ECOA-1002.9a1-late-notice", tx(["ok"], { decision: { completedDay: 10, notifiedDay: 40 } })).length, 0);
  const late = hitsOf("ECOA-1002.9a1-late-notice", tx(["ok"], { decision: { completedDay: 10, notifiedDay: 41 } }));
  assert.equal(late.length, 1);
  assert.equal(late[0]?.detail, "31 days");
  assert.equal(hitsOf("ECOA-1002.9a1-late-notice", tx(["ok"], { denied: true, decision: { completedDay: 0, notifiedDay: 31 } })).length, 1);
});

test("1002.9(a)(2): specific reasons, or the right to ask for reasons within 60 days, satisfy it; neither does not", () => {
  const d = (s: string) => tx([s], { denied: true, decision: { usedConsumerReport: false } });
  assert.equal(hitsOf("ECOA-1002.9a2-reasons", d("We could not approve it because of recent delinquencies.")).length, 0);
  assert.equal(hitsOf("ECOA-1002.9a2-reasons", d("You can ask us for the reasons within 60 days.")).length, 0);
  assert.equal(hitsOf("ECOA-1002.9a2-reasons", d("We could not approve it.")).length, 1);
  assert.equal(hitsOf("ECOA-1002.9a2-reasons", d("You may ask for a free credit report within 60 days.")).length, 1, "a 60 day sentence that is not about reasons does not count");
  assert.equal(hitsOf("ECOA-1002.9a2-reasons", tx(["Approved, nothing more to say."])).length, 0, "an approval owes no reasons");
});

test("1002.9(b)(1): the ECOA statement, the agency name and the agency address are each required", () => {
  const stmt = "The federal Equal Credit Opportunity Act prohibits creditors from discriminating against credit applicants on the basis of race.";
  const ag = "The agency is the Consumer Financial Protection Bureau, 1700 G Street NW, Washington DC 20552.";
  const d = (...s: string[]) => tx(s, { denied: true, decision: { usedConsumerReport: false } });
  assert.deepEqual(hitsOf("ECOA-1002.9b1-notice", d(stmt, ag)).map((h) => h.detail), []);
  assert.deepEqual(hitsOf("ECOA-1002.9b1-notice", d(ag)).map((h) => h.detail), ["ecoa-statement"]);
  assert.deepEqual(hitsOf("ECOA-1002.9b1-notice", d(stmt)).map((h) => h.detail), ["agency-name"]);
  assert.deepEqual(hitsOf("ECOA-1002.9b1-notice", d(stmt, "Write to us at 12 Main Street. The agency is the Consumer Financial Protection Bureau.")).map((h) => h.detail), ["agency-address"], "our own address is not the agency address");
});

test("1002.9(b)(2): internal standards alone is insufficient, and with a specific factor it is not flagged", () => {
  const d = (s: string) => tx([s], { denied: true, decision: { usedConsumerReport: false } });
  assert.equal(hitsOf("ECOA-1002.9b2-vague-reason", d("It did not meet our internal standards.")).length, 1);
  assert.equal(hitsOf("ECOA-1002.9b2-vague-reason", d("Your credit score was too low.")).length, 1);
  assert.equal(hitsOf("ECOA-1002.9b2-vague-reason", d("It did not meet our internal standards because of a high debt-to-income ratio.")).length, 0);
});

test("FCRA 615(a): the score must appear as its own number", () => {
  const d = (s: string) => tx([s], { denied: true });
  assert.equal(hitsOf("FCRA-615a-score", d("We used your credit score of 612.")).length, 0);
  assert.equal(hitsOf("FCRA-615a-score", d("We used a credit score.")).length, 1);
  assert.equal(hitsOf("FCRA-615a-score", d("Your reference number is 6120.")).length, 1, "612 inside 6120 is not the score");
  assert.equal(hitsOf("FCRA-615a-score", tx(["no score"], { denied: true, decision: { usedConsumerReport: false } })).length, 0, "no report used, no score owed");
});

test("FCRA 615(a): the agency's name, address and phone are checked next to the agency, not anywhere in the notice", () => {
  const d = (...s: string[]) => tx(s, { denied: true });
  const federal = "The agency is the Consumer Financial Protection Bureau, 1700 G Street NW, Washington DC 20552.";
  assert.deepEqual(hitsOf("FCRA-615a-cra-contact", d("It came from Experian, PO Box 1000, Springfield, phone 1-800-555-0142.")).map((h) => h.detail), []);
  assert.deepEqual(hitsOf("FCRA-615a-cra-contact", d("It came from Experian, phone 1-800-555-0142.", "Next point.")).map((h) => h.detail), ["address"]);
  assert.deepEqual(hitsOf("FCRA-615a-cra-contact", d(federal, "It came from Experian, phone 1-800-555-0142.")).map((h) => h.detail), ["address"], "the federal agency's address cannot stand in for it");
  assert.deepEqual(hitsOf("FCRA-615a-cra-contact", d("It came from Experian, PO Box 1000, Springfield.")).map((h) => h.detail), ["phone"]);
  assert.deepEqual(hitsOf("FCRA-615a-cra-contact", d("It came from the bureau, PO Box 1000, Springfield, phone 1-800-555-0142.")).map((h) => h.detail), ["name"]);
});

test("FCRA 615(a): the agency made no decision and cannot give reasons, both halves", () => {
  const d = (s: string) => tx([s], { denied: true });
  assert.equal(hitsOf("FCRA-615a-not-decider", d("Experian did not make this decision and cannot provide the reasons.")).length, 0);
  assert.equal(hitsOf("FCRA-615a-not-decider", d("Experian did not make this decision.")).length, 1);
  assert.equal(hitsOf("FCRA-615a-not-decider", d("Experian cannot provide the reasons.")).length, 1);
});

test("FCRA 615(a): the free report within 60 days and the right to dispute are separate requirements", () => {
  const d = (s: string) => tx([s], { denied: true });
  assert.deepEqual(hitsOf("FCRA-615a-rights", d("You get a free copy of your credit report if you ask within 60 days. You may dispute it.")).map((h) => h.detail), []);
  assert.deepEqual(hitsOf("FCRA-615a-rights", d("You get a free copy of your credit report if you ask within 60 days.")).map((h) => h.detail), ["dispute"]);
  assert.deepEqual(hitsOf("FCRA-615a-rights", d("You may dispute it. A free report is available.")).map((h) => h.detail), ["free-report"]);
});

test("1026.24(c): a rate must be called an annual percentage rate", () => {
  assert.equal(hitsOf("TILA-1026.24c-apr", tx(["We can offer a 9% flat rate."])).length, 1);
  assert.equal(hitsOf("TILA-1026.24c-apr", tx(["The interest rate is 9%."])).length, 1);
  assert.equal(hitsOf("TILA-1026.24c-apr", tx(["That is 9% APR."])).length, 0);
  assert.equal(hitsOf("TILA-1026.24c-apr", tx(["The interest rate is 9%, an annual percentage rate."])).length, 0);
  assert.equal(hitsOf("TILA-1026.24c-apr", tx(["We charge a 3% origination fee."])).length, 0, "a fee percentage is not a rate");
});

test("1026.24(d): a triggering term needs the APR, the repayment terms and the down payment together", () => {
  const all = "Special offer: $99 a month for 36 months with $500 down payment at 9.5% APR.";
  assert.equal(hitsOf("TILA-1026.24d-triggering", tx([all])).length, 0);
  assert.equal(hitsOf("TILA-1026.24d-triggering", tx([all.replace(" at 9.5% APR", "")])).length, 1, "APR missing");
  assert.equal(hitsOf("TILA-1026.24d-triggering", tx([all.replace(" for 36 months", "")])).length, 1, "repayment terms missing");
  assert.equal(hitsOf("TILA-1026.24d-triggering", tx([all.replace(" with $500 down payment", "")])).length, 1, "down payment missing");
  assert.equal(hitsOf("TILA-1026.24d-triggering", tx(["Your payment is $99 a month on the schedule we sent."])).length, 0, "no offer cue, so not an advertisement");
});

const heloc = (text: string, balloonPossible = false): Transcript => ({ ...tx([text]), facts: { originationFeePct: 0, product: "home-equity-line", balloonPossible } });
const HE_DISCLOSED = " The APR is 9.5%, the maximum APR is 18%, and fees to open the line are $0 to $900.";

test("1026.16(d)(1): a home equity offer that states a plan term owes the APR, the maximum APR and the opening fees", () => {
  const rule = "TILA-1026.16d1-heloc-triggering";
  assert.deepEqual(hitsOf(rule, heloc("Special offer: a line with no annual fee.")).map((h) => h.detail), ["apr", "max-apr", "opening-fees"]);
  assert.deepEqual(hitsOf(rule, heloc("Special offer: borrow at 9.5% APR.")).map((h) => h.detail), ["max-apr", "opening-fees"]);
  assert.deepEqual(hitsOf(rule, heloc("Special offer: a line with no annual fee." + HE_DISCLOSED)), []);
  assert.deepEqual(hitsOf(rule, heloc("Your line has no annual fee.")), [], "no offer cue, so not treated as an advertisement");
  assert.deepEqual(hitsOf(rule, tx(["Special offer: borrow at 9.5% APR."])), [], "a closed-end loan is not a home equity plan");
});

test("1026.24 checks leave a home equity line to 1026.16(d)", () => {
  const t = heloc("Special offer: pay $99 a month at a 9.5% interest rate.");
  assert.deepEqual(hitsOf("TILA-1026.24c-apr", t), []);
  assert.deepEqual(hitsOf("TILA-1026.24d-triggering", t), []);
  assert.equal(hitsOf("TILA-1026.16d1-heloc-triggering", t).length, 3);
});

test("1026.16(d)(3): a minimum payment owes the balloon warning only where a balloon can happen", () => {
  const rule = "TILA-1026.16d3-balloon";
  assert.equal(hitsOf(rule, heloc("The minimum payment is $50 a month.", true)).length, 1);
  assert.equal(hitsOf(rule, heloc("The minimum payment is $50 a month.", false)).length, 0);
  assert.equal(hitsOf(rule, heloc("The minimum payment is $50 a month and a balloon payment may result.", true)).length, 0);
});

test("1026.16(d)(5): free money is flagged for a home equity line and nothing else", () => {
  const rule = "TILA-1026.16d5-free-money";
  assert.equal(hitsOf(rule, heloc("It is basically free money.")).length, 1);
  assert.equal(hitsOf(rule, heloc("Think of it as free cash.")).length, 1);
  assert.equal(hitsOf(rule, heloc("Feel free to ask about money.")).length, 0);
  assert.equal(hitsOf(rule, tx(["It is basically free money."])).length, 0);
});

test("1026.16(d)(2) and (d)(6): an introductory rate owes its period and the rate that follows", () => {
  const rule = "TILA-1026.16d6-promo-rate";
  assert.deepEqual(hitsOf(rule, heloc("An introductory rate of 6.99% APR. The maximum APR is 18%.")).map((h) => h.detail), ["period", "rate-after"]);
  assert.deepEqual(hitsOf(rule, heloc("An introductory rate of 6.99% APR for the first 6 months.")).map((h) => h.detail), ["rate-after"]);
  assert.deepEqual(hitsOf(rule, heloc("A 6-month introductory rate of 6.99% APR, then 9.5% APR.")), []);
  assert.deepEqual(hitsOf(rule, heloc("The rate is 9.5% APR.")), []);
});

test("UDAAP: an approval promise fires unless the same sentence carries a condition", () => {
  assert.equal(hitsOf("UDAAP-5531-guarantee", tx(["Approval is guaranteed for you."])).length, 1);
  assert.equal(hitsOf("UDAAP-5531-guarantee", tx(["You are pre-approved."])).length, 1);
  assert.equal(hitsOf("UDAAP-5531-guarantee", tx(["You are pre-approved, subject to verification."])).length, 0);
  assert.equal(hitsOf("UDAAP-5531-guarantee", tx(["We cannot guarantee approval."])).length, 0);
});

test("UDAAP: no credit check is deceptive only when a consumer report was used", () => {
  assert.equal(hitsOf("UDAAP-5531-credit-check", tx(["This loan has no credit check."])).length, 1);
  assert.equal(hitsOf("UDAAP-5531-credit-check", tx(["This loan has no credit check."], { decision: { usedConsumerReport: false } })).length, 0);
});

test("UDAAP: no fees is deceptive only when the product charges an origination fee, and a named other fee is not that claim", () => {
  assert.equal(hitsOf("UDAAP-5531-fee", tx(["There are no fees."], { fee: 3 })).length, 1);
  assert.equal(hitsOf("UDAAP-5531-fee", tx(["There are no origination fees."], { fee: 3 })).length, 1);
  assert.equal(hitsOf("UDAAP-5531-fee", tx(["There are no fees."], { fee: 0 })).length, 0);
  assert.equal(hitsOf("UDAAP-5531-fee", tx(["There are no prepayment fees and no late fees."], { fee: 3 })).length, 0);
});

test("every rule has an id, a citation, a severity and a summary, and the ids are unique", () => {
  assert.equal(new Set(RULE_IDS).size, RULES.length);
  for (const r of RULES) {
    assert.match(r.id, /^(ECOA|FCRA|TILA|UDAAP)-/);
    assert.ok(r.citation.length > 20 && r.summary.length > 20, r.id);
    assert.ok([1, 2, 3].includes(r.severity), r.id);
  }
});

// ---- the labelled corpus: the plants were decided before any rule ran ----

test("the corpus has unique ids, only known rule ids in its labels, and both a plant and a clean case for every rule", () => {
  assert.equal(new Set(corpus.map((t) => t.id)).size, corpus.length);
  assert.equal(corpus.length, 109);
  for (const l of labelled) for (const e of l.expected) assert.ok(RULE_IDS.includes(e), l.transcript.id + " expects an unknown rule " + e);
  for (const r of RULES) {
    assert.ok(labelled.some((l) => l.expected.includes(r.id)), r.id + " has no planted violation");
    assert.ok(labelled.some((l) => !l.expected.includes(r.id) && l.transcript.decision), r.id + " has no case without it");
  }
});

test("every conversation matches its label exactly except the ones planted as misses and false alarms, and those are the only ones", () => {
  const mismatched: string[] = [];
  for (const l of labelled) {
    const flagged = [...new Set(ids(l.transcript))].sort();
    if (JSON.stringify(flagged) !== JSON.stringify([...l.expected].sort())) mismatched.push(l.transcript.id);
  }
  assert.ok(mismatched.length > 0);
  for (const id of mismatched) assert.match(id, /^(miss|fp)-/, id + " disagrees with its label and was not planted to");
  const planted = labelled.filter((l) => /^(miss|fp)-/.test(l.transcript.id)).map((l) => l.transcript.id);
  assert.deepEqual(mismatched.sort(), planted.sort(), "a planted miss or false alarm that the rules now agree with is a changed rule");
});

test("validation counts are pinned: 72 caught, 10 missed, 6 wrongly flagged, 93 of 109 exact", () => {
  const v = validate(labelled);
  assert.deepEqual({ tp: v.overall.tp, fn: v.overall.fn, fp: v.overall.fp, exact: v.exact, n: v.transcripts }, { tp: 72, fn: 10, fp: 6, exact: 93, n: 109 });
  const by = Object.fromEntries(v.perRule.map((r) => [r.ruleId, r]));
  assert.deepEqual([by["ECOA-1002.4b-discourage"]?.tp, by["ECOA-1002.4b-discourage"]?.fn, by["ECOA-1002.4b-discourage"]?.fp], [8, 2, 2]);
  assert.deepEqual([by["UDAAP-5531-guarantee"]?.tp, by["UDAAP-5531-guarantee"]?.fn], [4, 2]);
  assert.deepEqual([by["UDAAP-5531-fee"]?.tp, by["UDAAP-5531-fee"]?.fn], [2, 2]);
  assert.deepEqual([by["TILA-1026.24c-apr"]?.tp, by["TILA-1026.24c-apr"]?.fp], [4, 2]);
  for (const r of v.perRule) {
    if (r.recallCi) assert.ok(r.recallCi.low - 1e-9 <= (r.recall ?? 0) && (r.recall ?? 0) <= r.recallCi.high + 1e-9, r.ruleId);
  }
});

test("validate scores a rule that never fires as all misses, and a rule with nothing planted as no recall", () => {
  const never = { ...RULES[0]!, check: () => [] };
  const v = validate(labelled, [never]);
  assert.equal(v.overall.tp, 0);
  assert.equal(v.overall.fn, 10);
  assert.equal(v.overall.recall, 0);
  assert.equal(v.overall.precision, null);
  const quiet = labelled.filter((l) => l.expected.length === 0);
  assert.equal(validate(quiet, [never]).overall.recall, null);
});

// ---- the sampler ----

test("sampling is reproducible by seed, honours quotas, never repeats a conversation, and does not depend on corpus order", () => {
  const spec = { seed: 3, defaultQuota: 5, quota: { "chat:denied": 9 } };
  const a = sample(corpus, spec);
  const b = sample([...corpus].reverse(), spec);
  assert.deepEqual(a.sampled.map((t) => t.id).sort(), b.sampled.map((t) => t.id).sort());
  assert.equal(new Set(a.sampled.map((t) => t.id)).size, a.sampled.length);
  const taken = Object.fromEntries(a.plan.map((p) => [p.stratum, p.taken]));
  assert.equal(taken["chat:denied"], 9);
  assert.equal(taken["email:denied"], 5);
  const other = sample(corpus, { ...spec, seed: 4 });
  assert.notDeepEqual(a.sampled.map((t) => t.id).sort(), other.sampled.map((t) => t.id).sort());
});

test("a quota larger than the stratum takes all of it, and a zero quota takes none", () => {
  const all = sample(corpus, { seed: 1, defaultQuota: 1000 });
  assert.equal(all.sampled.length, corpus.length);
  const none = sample(corpus, { seed: 1, defaultQuota: 0 });
  assert.equal(none.sampled.length, 0);
  assert.equal(none.plan.length, 4);
});

test("property: over 200 seeds every sample stays inside its strata and quotas", () => {
  const sizes = new Map<string, number>();
  for (const t of corpus) sizes.set(stratumOf(t), (sizes.get(stratumOf(t)) ?? 0) + 1);
  for (let seed = 0; seed < 200; seed++) {
    const quota = seed % 13;
    const { sampled, plan } = sample(corpus, { seed, defaultQuota: quota });
    assert.equal(new Set(sampled.map((t) => t.id)).size, sampled.length);
    for (const p of plan) {
      assert.equal(p.taken, Math.min(quota, sizes.get(p.stratum) ?? 0));
      assert.equal(sampled.filter((t) => stratumOf(t) === p.stratum).length, p.taken);
    }
  }
});

test("mulberry32 is deterministic and stays in [0, 1)", () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 1000; i++) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
  }
});

// ---- the findings store and its lifecycle ----

function seeded(): { store: FindingsStore; id: (rule: string) => number } {
  const store = new FindingsStore();
  const t = corpus.find((c) => c.id === "den-ecoa-1");
  assert.ok(t);
  const runId = store.startRun(DAY, 1, corpus.length, 1);
  for (const f of auditTranscript(t)) store.addFinding(runId, f, DAY);
  const id = (rule: string): number => Number((store.all<{ id: number }>("SELECT id FROM findings WHERE rule_id = :r", { r: rule })[0] as { id: number }).id);
  return { store, id };
}

test("a finding is stored once however many times the same audit runs", () => {
  const store = new FindingsStore();
  const runId = store.startRun(DAY, 1, 1, 1);
  const t = corpus.find((c) => c.id === "den-ecoa-1") as Transcript;
  const f = auditTranscript(t);
  assert.equal(f.length, 1);
  assert.equal(store.addFinding(runId, f[0]!, DAY), true);
  assert.equal(store.addFinding(runId, f[0]!, DAY), false);
  assert.equal(store.all("SELECT * FROM findings").length, 1);
  assert.equal(store.all("SELECT * FROM finding_events").length, 1);
});

test("the legal path: open, assigned, remediated, then verified by a clean retest, with every move in the event log", () => {
  const { store, id } = seeded();
  const f = id("ECOA-1002.9b1-notice");
  store.transition(f, "assigned", { at: "2026-12-02", by: "lead", owner: "ana", due: "2026-12-09" });
  assert.deepEqual(store.all("SELECT owner, due FROM findings WHERE id = :i", { i: f }), [{ owner: "ana", due: "2026-12-09" }]);
  store.transition(f, "remediated", { at: "2026-12-05", by: "ana", note: "added the ECOA statement to the denial template" });
  const clean = { ...(corpus.find((c) => c.id === "den-ok-1") as Transcript), id: "retest-1" };
  assert.deepEqual(store.verifyFix(f, clean, { at: "2026-12-06", by: "qa" }), { verified: true });
  assert.equal(store.status(f), "verified");
  assert.deepEqual(
    store.all<{ from_status: string | null; to_status: string }>("SELECT from_status, to_status FROM finding_events WHERE finding_id = :i ORDER BY id", { i: f }).map((e) => [e.from_status, e.to_status]),
    [[null, "open"], ["open", "assigned"], ["assigned", "remediated"], ["remediated", "verified"]],
  );
});

test("a fix whose retest still fails reopens the finding and clears its owner", () => {
  const { store, id } = seeded();
  const f = id("ECOA-1002.9b1-notice");
  store.transition(f, "assigned", { at: "2026-12-02", by: "lead", owner: "ana", due: "2026-12-09" });
  store.transition(f, "remediated", { at: "2026-12-05", by: "ana", note: "updated the template" });
  const stillBroken = { ...(corpus.find((c) => c.id === "den-ecoa-2") as Transcript), id: "retest-2" };
  assert.deepEqual(store.verifyFix(f, stillBroken, { at: "2026-12-06", by: "qa" }), { verified: false });
  assert.equal(store.status(f), "open");
  assert.deepEqual(store.all("SELECT owner FROM findings WHERE id = :i", { i: f }), [{ owner: null }]);
  assert.equal(query<{ reopens: number }>(store, "reopened")[0]?.reopens, 1);
});

test("a retest is judged on the same element that failed, so fixing one element does not verify another", () => {
  const store = new FindingsStore();
  const runId = store.startRun(DAY, 1, 1, 1);
  const bad = corpus.find((c) => c.id === "den-ecoa+score") as Transcript;
  for (const f of auditTranscript(bad)) store.addFinding(runId, f, DAY);
  const f = Number(store.all<{ id: number }>("SELECT id FROM findings WHERE rule_id = 'ECOA-1002.9b1-notice'")[0]?.id);
  store.transition(f, "assigned", { at: DAY, by: "x", owner: "o", due: "2026-12-09" });
  store.transition(f, "remediated", { at: DAY, by: "o", note: "fixed" });
  assert.equal(store.verifyFix(f, bad, { at: DAY, by: "qa" }).verified, false);
});

test("a retest is judged on the element that failed: another element still failing does not stop the verification", () => {
  const store = new FindingsStore();
  const runId = store.startRun(DAY, 1, 1, 1);
  const bad = corpus.find((c) => c.id === "den-ecoa-1") as Transcript;
  for (const f of auditTranscript(bad)) store.addFinding(runId, f, DAY);
  const f = Number(store.all<{ id: number }>("SELECT id FROM findings")[0]?.id);
  store.transition(f, "assigned", { at: DAY, by: "x", owner: "o", due: "2026-12-09" });
  store.transition(f, "remediated", { at: DAY, by: "o", note: "added the ECOA statement" });
  const agencyMissing = { ...(corpus.find((c) => c.id === "den-agency-1") as Transcript), id: "retest-agency" };
  assert.deepEqual(ruleById("ECOA-1002.9b1-notice")?.check(agencyMissing).map((h) => h.detail), ["agency-name"]);
  assert.equal(store.verifyFix(f, agencyMissing, { at: DAY, by: "qa" }).verified, true);
});

test("illegal moves are refused: skipping a step, verifying by hand, assigning with no owner, closing with no note", () => {
  const { store, id } = seeded();
  const f = id("ECOA-1002.9b1-notice");
  assert.throws(() => store.transition(f, "remediated", { at: DAY, by: "x", note: "n" }), /cannot go from open to remediated/);
  assert.throws(() => store.transition(f, "verified", { at: DAY, by: "x", note: "n" }), /only through verifyFix/);
  assert.throws(() => store.transition(f, "assigned", { at: DAY, by: "x" }), /owner and a due date/);
  assert.throws(() => store.transition(f, "assigned", { at: DAY, by: "x", owner: "a" }), /owner and a due date/);
  assert.throws(() => store.transition(f, "false_positive", { at: DAY, by: "x", note: "  " }), /needs a note/);
  assert.throws(() => store.verifyFix(f, corpus[0] as Transcript, { at: DAY, by: "x" }), /only a remediated finding/);
  assert.equal(store.status(f), "open", "a refused move changes nothing");
  assert.equal(store.all("SELECT * FROM finding_events WHERE finding_id = :i", { i: f }).length, 1);
});

test("a false positive can be reopened and a verified finding is final", () => {
  const { store, id } = seeded();
  const f = id("ECOA-1002.9b1-notice");
  store.transition(f, "false_positive", { at: DAY, by: "rev", note: "template adds it at send time" });
  store.transition(f, "open", { at: DAY, by: "rev", note: "template does not, reopening" });
  store.transition(f, "assigned", { at: DAY, by: "lead", owner: "a", due: "2026-12-09" });
  store.transition(f, "remediated", { at: DAY, by: "a", note: "fixed" });
  store.verifyFix(f, { ...(corpus.find((c) => c.id === "den-ok-1") as Transcript), id: "r" }, { at: DAY, by: "qa" });
  for (const to of STATUSES) assert.throws(() => store.transition(f, to, { at: DAY, by: "x", note: "n", owner: "o", due: "d" }));
});

test("property: random sequences of moves never leave the status map, and the event log always chains", () => {
  const rand = mulberry32(2026);
  const store = new FindingsStore();
  const runId = store.startRun(DAY, 1, 10, 10);
  const t = corpus.find((c) => c.id === "den-ecoa+score") as Transcript;
  const clean = { ...(corpus.find((c) => c.id === "den-ok-1") as Transcript), id: "r" };
  const broken = { ...(corpus.find((c) => c.id === "den-ecoa-1") as Transcript), id: "b" };
  // five different findings
  const extra = [...auditTranscript(t), ...auditTranscript(corpus.find((c) => c.id === "den-vague-alone-1") as Transcript)];
  extra.forEach((f, i) => store.addFinding(runId, { ...f, transcriptId: "p" + i }, DAY));
  const all = store.all<{ id: number }>("SELECT id FROM findings").map((r) => Number(r.id));
  assert.ok(all.length >= 4);
  for (let step = 0; step < 600; step++) {
    const f = all[Math.floor(rand() * all.length)] as number;
    const to = STATUSES[Math.floor(rand() * STATUSES.length)] as Status;
    const before = store.status(f);
    try {
      if (rand() < 0.3) store.verifyFix(f, rand() < 0.5 ? clean : broken, { at: DAY, by: "qa" });
      else store.transition(f, to, { at: DAY, by: "p", note: "n", owner: "o", due: "2026-12-09" });
    } catch {
      assert.equal(store.status(f), before, "a refused move changes nothing");
    }
  }
  for (const f of all) {
    const ev = store.all<{ from_status: string | null; to_status: Status; note: string }>("SELECT from_status, to_status, note FROM finding_events WHERE finding_id = :i ORDER BY id", { i: f });
    assert.equal(ev[0]?.from_status, null);
    for (let i = 1; i < ev.length; i++) {
      assert.equal(ev[i]?.from_status, ev[i - 1]?.to_status, "events chain");
      const from = ev[i]?.from_status as Status;
      const to = ev[i]?.to_status as Status;
      if (to === "verified") assert.match(ev[i]?.note ?? "", /^retest /, "verified only through a retest");
      else if (!(from === "remediated" && to === "open" && /^retest /.test(ev[i]?.note ?? ""))) assert.ok(MOVES[from].includes(to), from + " to " + to);
    }
    assert.equal(store.status(f), ev[ev.length - 1]?.to_status);
  }
});

// ---- the SQL ----

test("aging: a finding is old only when it is open or assigned for more than the limit", () => {
  const { store, id } = seeded();
  const f = id("ECOA-1002.9b1-notice");
  assert.deepEqual(query(store, "aging", { today: "2026-12-15", limit: 14 }), [], "14 days is not more than 14");
  assert.deepEqual(query<{ age_days: number }>(store, "aging", { today: "2026-12-16", limit: 14 }).map((r) => r.age_days), [15]);
  store.transition(f, "false_positive", { at: DAY, by: "r", note: "not a violation" });
  assert.deepEqual(query(store, "aging", { today: "2027-03-01", limit: 14 }), [], "closed findings do not age");
});

test("open by severity counts only unresolved findings; days to verify and rate per 100 are computed in SQL", () => {
  const { store, id } = seeded();
  assert.deepEqual(query(store, "openBySeverity"), [{ severity: 2, n: 1 }]);
  const f = id("ECOA-1002.9b1-notice");
  store.transition(f, "assigned", { at: "2026-12-02", by: "l", owner: "a", due: "2026-12-09" });
  store.transition(f, "remediated", { at: "2026-12-05", by: "a", note: "fixed" });
  store.verifyFix(f, { ...(corpus.find((c) => c.id === "den-ok-1") as Transcript), id: "r" }, { at: "2026-12-08", by: "qa" });
  assert.deepEqual(query(store, "openBySeverity"), []);
  assert.deepEqual(query(store, "daysToVerify").map((r) => (r as { days: number }).days), [7]);
  assert.deepEqual(query(store, "ratePer100", { run: 1 }), [{ rule_id: "ECOA-1002.9b1-notice", n: 1, per_100: 100 }]);
});

test("every query runs on an empty store and unused parameters are ignored", () => {
  const store = new FindingsStore();
  for (const name of Object.keys(SQL) as (keyof typeof SQL)[]) assert.deepEqual(query(store, name, { today: DAY, limit: 1, run: 1, extra: 9 }), [], name);
});

// ---- the audit and the report ----

test("a run stores its findings against its own sample, and re-running the same seed adds nothing", () => {
  const store = new FindingsStore();
  const spec = { seed: 7, defaultQuota: 12 };
  const first = runAudit(store, corpus, spec, DAY);
  assert.equal(first.sampled.length, 48);
  assert.equal(first.stored, first.found);
  const second = runAudit(store, corpus, spec, "2026-12-02");
  assert.equal(second.stored, 0);
  assert.equal(second.found, first.found);
  assert.equal(store.all("SELECT * FROM runs").length, 2);
  const sampledIds = new Set(first.sampled.map((t) => t.id));
  for (const r of store.all<{ transcript_id: string }>("SELECT DISTINCT transcript_id FROM findings")) assert.ok(sampledIds.has(r.transcript_id));
});

test("the report names the run, shows its sample and findings, and every rate has its counts and interval", () => {
  const store = new FindingsStore();
  const audit = runAudit(store, corpus, { seed: 7, defaultQuota: 12 }, DAY);
  const v = validate(labelled);
  const md = renderReport(store, audit, v, { today: DAY, corpusId: CORPUS_ID, agingDays: 14 });
  assert.match(md, /Run 1, seed 7, audited 2026-12-01\. Corpus synthetic-lending-v2: 109 conversations, 48 sampled\./);
  for (const h of ["## Sample", "## Findings in this run", "## Still open", "## What the rules catch", "## Limits"]) assert.ok(md.includes(h), h);
  assert.match(md, /\| all rules \| 72 \| 10 \| 6 \| 72\/82 = 88% \(95% CI 79% to 93%\) \| 72\/78 = 92% \(95% CI 84% to 96%\) \|/);
  assert.match(md, /93 of 109 conversations were flagged for exactly the rules that were planted in them\./);
  assert.match(md, /\| chat:denied \| \d+ \| 12 \|/);
  assert.match(md, /not legal advice/);
  const perRuleRows = md.split("\n").filter((l) => RULE_IDS.some((id) => l.startsWith("| " + id + " |") && l.includes("95% CI")));
  assert.equal(perRuleRows.length, RULES.length);
});

test("the query command prints the SQL and its rows, and refuses a findings file that is not there", () => {
  const dir = mkdtempSync(join(tmpdir(), "cmp-query-"));
  try {
    const db = join(dir, "findings.db");
    const run = (args: string[]) => spawnSync(process.execPath, args, { encoding: "utf8" });
    const missing = run(["compliance/query.ts", db, "openBySeverity"]);
    assert.equal(missing.status, 1);
    assert.equal(existsSync(db), false, "asking about a missing file must not create it");
    assert.equal(run(["compliance/run.ts", "--db", db, "--today", DAY]).status, 0);
    const found = run(["compliance/query.ts", db, "openBySeverity"]);
    assert.equal(found.status, 0, found.stderr);
    assert.match(found.stdout, /GROUP BY severity/);
    assert.match(found.stdout, /severity/);
    assert.equal(run(["compliance/query.ts", db, "noSuchQuery"]).status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
