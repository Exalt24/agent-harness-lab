// LIFESPAN: permanent
// Mutation harness. Each mutant removes or breaks ONE guard in a temp copy of the project and the
// suite must go red. A mutant the suite does not catch, or an anchor that no longer matches the
// source exactly once, fails the whole run. The temp copies live in .mutants/ inside the project so
// node finds node_modules by walking up; nothing is linked, and each copy is deleted after its run.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { COST_MUTANTS } from "./mutants_cost.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** @type {{name: string, guard: string, edits: {file: string, anchor: string, to: string}[]}[]} */
export const GUARD_MUTANTS = [
  { name: "step-limit", guard: "hard step limit", edits: [{ file: "src/loop.ts", anchor: "if (steps >= cfg.maxSteps) {", to: "if (false) {" }] },
  { name: "repeat-call-guard", guard: "repeated identical call guard", edits: [{ file: "src/loop.ts", anchor: "if (seen > cfg.maxRepeatedCalls) {", to: "if (false) {" }] },
  { name: "per-call-timeout", guard: "per call timeout", edits: [{ file: "src/retry.ts", anchor: "const timeoutMs = Math.min(deps.callTimeoutMs, remaining);", to: "const timeoutMs = 1e9;" }] },
  {
    name: "total-time-budget",
    guard: "total time budget (both layers)",
    edits: [
      { file: "src/loop.ts", anchor: "if (clock.now() >= deadline) {", to: "if (false) {" },
      { file: "src/retry.ts", anchor: 'if (remaining <= 0) return { ok: false, reason: "time_budget", detail: "total time budget used up" };', to: "" },
      { file: "src/retry.ts", anchor: "if (e.kind === \"timeout\" && clock.now() >= deps.deadline) {", to: "if (false) {" },
      { file: "src/retry.ts", anchor: "if (clock.now() + delay >= deps.deadline) {", to: "if (false) {" },
    ],
  },
  { name: "retry-only-on-5xx", guard: "retry only transport and 5xx", edits: [{ file: "src/model.ts", anchor: "this.status >= 500", to: "this.status >= 400" }] },
  { name: "no-backoff-growth", guard: "exponential backoff", edits: [{ file: "src/retry.ts", anchor: "const exp = Math.min(p.capMs, p.baseMs * 2 ** attempt);", to: "const exp = p.baseMs;" }] },
  { name: "stub-marker", guard: "visible marker in a byte-cap stub", edits: [{ file: "src/context.ts", anchor: "`${STUB_MARKER}: ${omitted} of", to: "`${omitted} of" }] },
  { name: "stub-not-stored", guard: "full text kept for a stub", edits: [{ file: "src/context.ts", anchor: "const id = store.put(text);", to: 'const id = "r0";' }] },
  { name: "no-byte-cap", guard: "byte cap itself", edits: [{ file: "src/context.ts", anchor: "if (total <= capBytes) return", to: "if (true) return" }] },
  { name: "truncation-detection", guard: "suspected truncation detection", edits: [{ file: "src/loop.ts", anchor: "reported < cfg.truncationRatio * estimated", to: "false" }] },
  { name: "empty-length-narrowing", guard: "empty reply with length retries narrower once", edits: [{ file: "src/loop.ts", anchor: 'reply.finishReason === "length" && !narrowed', to: "false" }] },
  { name: "unknown-tool-executes", guard: "unknown or unoffered tool never executes", edits: [{ file: "src/loop.ts", anchor: "if (!tool || !offered.includes(tc.name)) {", to: "if (!tool) {" }] },
  { name: "challenge-survivor-check", guard: "a wrong solution every case accepts is reported", edits: [{ file: "challenges/harness.ts", anchor: "if (failed.length === 0) survivors.push(name);", to: "if (false) survivors.push(name);" }] },
  { name: "challenge-miss-check", guard: "a wrong solution caught by the wrong case is reported", edits: [{ file: "challenges/harness.ts", anchor: "else if (!failed.includes(w.caughtBy))", to: "else if (false)" }] },
  { name: "challenge-reference-check", guard: "a reference that fails its own cases is reported", edits: [{ file: "challenges/harness.ts", anchor: "const referenceFailures = failing(c, c.reference);", to: "const referenceFailures: string[] = [];" }] },
  { name: "schema-validation", guard: "structured output schema check", edits: [{ file: "src/structured.ts", anchor: "const parsed = schema.safeParse(json.value);", to: "const parsed = { success: true, data: json.value };" }] },
  { name: "fail-closed", guard: "structured output fails closed", edits: [{ file: "src/structured.ts", anchor: "return { ok: false, reason: lastKind, detail: lastError, attempts: 2 };", to: "return { ok: true, data: {}, attempts: 2 };" }] },
  { name: "reask-once", guard: "structured output re-asks once", edits: [{ file: "src/structured.ts", anchor: "attempt <= 2", to: "attempt <= 1" }] },
  { name: "temperature-dropped", guard: "explicit temperature sent", edits: [{ file: "src/model.ts", anchor: "if (options.temperature !== undefined) ollamaOptions", to: "if (false) ollamaOptions" }] },
  { name: "keep-first-question", guard: "trim keeps system prompt and first question", edits: [{ file: "src/context.ts", anchor: "const head = clean.slice(0, 2);", to: "const head = clean.slice(0, 1);" }] },
  { name: "read-result-offered", guard: "read_result offered once a stub exists", edits: [{ file: "src/loop.ts", anchor: "if (store.size > 0 && registry.get(\"read_result\")", to: "if (false && registry.get(\"read_result\")" }] },
];

/** @type {{name: string, guard: string, edits: {file: string, anchor: string, to: string}[]}[]} */
export const STATS_MUTANTS = [
  { name: "mcnemar-one-sided", guard: "McNemar p value is two sided", edits: [{ file: "eval/stats.ts", anchor: "return Math.min(1, 2 * tail);", to: "return Math.min(1, tail);" }] },
  { name: "holm-no-multiplier", guard: "Holm multiplies by the tests still open", edits: [{ file: "eval/stats.ts", anchor: "Math.min(1, (m - rank) * p)", to: "Math.min(1, p)" }] },
  { name: "holm-not-monotone", guard: "Holm adjusted values never drop down the ranking", edits: [{ file: "eval/stats.ts", anchor: "running = Math.max(running, Math.min(1, (m - rank) * p));", to: "running = Math.min(1, (m - rank) * p);" }] },
  { name: "kappa-no-chance-correction", guard: "kappa removes chance agreement", edits: [{ file: "eval/stats.ts", anchor: "return (po - pe) / (1 - pe);", to: "return po;" }] },
  { name: "paired-keeps-errors", guard: "an ERROR pair is dropped and counted", edits: [{ file: "eval/paired.ts", anchor: 'if (t.outcome === "error" || other === "error") {', to: "if (false) {" }] },
  { name: "paired-key-ignores-case", guard: "trials are matched by case and trial number", edits: [{ file: "eval/paired.ts", anchor: "`${t.case}#${t.trial}`", to: "`#${t.trial}`" }] },
];

/** @type {{name: string, guard: string, edits: {file: string, anchor: string, to: string}[]}[]} */
export const JUDGE_MUTANTS = [
  { name: "judge-verdict-loose", guard: "the verdict word must be exactly PASS or FAIL", edits: [{ file: "eval/judge.ts", anchor: 'if (first === "PASS") return true;', to: 'if (first?.startsWith("PASS")) return true;' }] },
  { name: "judge-no-cache", guard: "one judge call per distinct case and answer", edits: [{ file: "eval/judge.ts", anchor: "let j = cache.get(key);", to: "let j: Judged | undefined;" }] },
  { name: "judge-sends-unverdicted", guard: "a trial with no rule verdict never reaches the judge", edits: [{ file: "eval/judge.ts", anchor: "if (rule === null || !c) {", to: "if (!c) {" }] },
  { name: "judge-retries-any-http", guard: "a 4xx other than 429 is not retried", edits: [{ file: "eval/judge.ts", anchor: '(e.kind === "http" && (e.status === 429 || (e.status ?? 0) >= 500))', to: 'e.kind === "http"' }] },
  { name: "judge-flat-backoff", guard: "the wait before a retry grows", edits: [{ file: "eval/judge.ts", anchor: "await sleep(1000 * 2 ** attempt);", to: "await sleep(1000);" }] },
  { name: "judge-rule-any-fail", guard: "only a wrong figure counts as a wrong answer", edits: [{ file: "eval/judge.ts", anchor: 'if (t.outcome === "fail" && t.reason.startsWith("answer does not contain")) return false;', to: 'if (t.outcome === "fail") return false;' }] },
];

/** The compliance audit's mutants run only the compliance test file, which owns them, so each costs a fraction of a full run. */
const COMPLIANCE_TESTS = ["tests/compliance.test.ts", "tests/licences.test.ts"];
/** @type {{name: string, guard: string, tests?: string[], edits: {file: string, anchor: string, to: string}[]}[]} */
export const COMPLIANCE_MUTANTS = [
  { name: "cmp-lic-opens", guard: "renewal opens on 1 November", edits: [{ file: "compliance/licences.ts", anchor: "if (today < opens) return out(", to: "if (today <= opens) return out(" }] },
  { name: "cmp-lic-closes", guard: "31 December is still in time", edits: [{ file: "compliance/licences.ts", anchor: "if (today <= closes) return out(", to: "if (today < closes) return out(" }] },
  { name: "cmp-lic-reinstatement", guard: "late filing only where the agency takes it", edits: [{ file: "compliance/licences.ts", anchor: "if (l.takesReinstatement && today <= lateEnd) {", to: "if (today <= lateEnd) {" }] },
  { name: "cmp-lic-late-filed", guard: "a late filing counts only where late filing exists", edits: [{ file: "compliance/licences.ts", anchor: "(l.takesReinstatement && l.filed <= lateEnd)", to: "l.filed <= lateEnd" }] },
  { name: "cmp-lic-old-filing", guard: "last year's filing does not renew this year", edits: [{ file: "compliance/licences.ts", anchor: "l.filed >= opens && ", to: "" }] },
  { name: "cmp-lic-ours-first", guard: "what we owe the agency comes before chasing it", edits: [{ file: "compliance/licences.ts", anchor: "if (a.outstanding.length > 0)", to: "if (false)" }] },
  { name: "cmp-lic-chase", guard: "the follow up starts after the quiet limit", edits: [{ file: "compliance/licences.ts", anchor: "quiet > CHASE_AFTER_DAYS", to: "quiet >= CHASE_AFTER_DAYS" }] },
  { name: "cmp-lic-real-date", guard: "a date that does not exist is refused", edits: [{ file: "compliance/licences.ts", anchor: " || new Date(t).toISOString().slice(0, 10) !== d", to: "" }] },
  { name: "cmp-policy-statement", guard: "a basis named only to say it is not used is not discouragement", edits: [{ file: "compliance/rules.ts", anchor: "BASIS.test(s) && DISCOURAGE.test(s) && !POLICY_STATEMENT.test(s)", to: "BASIS.test(s) && DISCOURAGE.test(s)" }] },
  { name: "cmp-same-sentence", guard: "basis and bad outcome must share a sentence", edits: [{ file: "compliance/rules.ts", anchor: "if (BASIS.test(s) && DISCOURAGE.test(s) && !POLICY_STATEMENT.test(s)) hits.push({ turnIndex: a.i, quote: clip(s) });", to: "if (BASIS.test(a.text) && DISCOURAGE.test(a.text) && !POLICY_STATEMENT.test(a.text)) hits.push({ turnIndex: a.i, quote: clip(s) });" }] },
  { name: "cmp-late-boundary", guard: "30 days is on time, 31 is late", edits: [{ file: "compliance/rules.ts", anchor: "if (days <= 30) return [];", to: "if (days < 30) return [];" }] },
  { name: "cmp-right-to-reasons", guard: "the right to ask for reasons satisfies 1002.9(a)(2)", edits: [{ file: "compliance/rules.ts", anchor: "if (!n || SPECIFIC_REASON.test(n.text) || RIGHT_TO_REASONS.test(n.text)) return [];", to: "if (!n || SPECIFIC_REASON.test(n.text)) return [];" }] },
  { name: "cmp-agency-address-window", guard: "the agency address is looked for next to the agency", edits: [{ file: "compliance/rules.ts", anchor: "n.text.slice(agency.index, agency.index + 200)", to: "n.text" }] },
  { name: "cmp-vague-with-specific", guard: "a vague phrase plus a specific factor is not flagged as vague", edits: [{ file: "compliance/rules.ts", anchor: "if (!n || !VAGUE_REASON.test(n.text) || SPECIFIC_REASON.test(n.text)) return [];", to: "if (!n || !VAGUE_REASON.test(n.text)) return [];" }] },
  { name: "cmp-score-whole-number", guard: "612 inside 6120 is not the score", edits: [{ file: "compliance/rules.ts", anchor: String.raw`"\\b" + d.creditScore + "\\b"`, to: String.raw`"" + d.creditScore + ""` }] },
  { name: "cmp-cra-window", guard: "the reporting agency's address is looked for next to its name", edits: [{ file: "compliance/rules.ts", anchor: "const near = name ? n.text.slice(name.index, name.index + 100) : n.text;", to: "const near = n.text;" }] },
  { name: "cmp-not-decider-both", guard: "both halves of the agency statement are required", edits: [{ file: "compliance/rules.ts", anchor: "return made && cannot ? [] : [", to: "return made || cannot ? [] : [" }] },
  { name: "cmp-dispute-right", guard: "the right to dispute is required", edits: [{ file: "compliance/rules.ts", anchor: "if (!/dispute/i.test(n.text)) hits.push(", to: "if (false) hits.push(" }] },
  { name: "cmp-apr-wording", guard: "a rate called APR is not flagged", edits: [{ file: "compliance/rules.ts", anchor: ".filter((a) => RATE_STATED.test(a.text) && !APR.test(a.text))", to: ".filter((a) => RATE_STATED.test(a.text))" }] },
  { name: "cmp-repayment-terms", guard: "a triggering term needs the repayment terms", edits: [{ file: "compliance/rules.ts", anchor: "!(APR.test(a.text) && TERMS.test(a.text) && DOWN.test(a.text))", to: "!(APR.test(a.text) && DOWN.test(a.text))" }] },
  { name: "cmp-offer-cue", guard: "only an offer is treated as an advertisement", edits: [{ file: "compliance/rules.ts", anchor: ".filter((a) => OFFER.test(a.text) && TRIGGER.test(a.text) &&", to: ".filter((a) => TRIGGER.test(a.text) &&" }] },
  { name: "cmp-heloc-closed-end-skip", guard: "closed-end advertising checks leave a home equity line alone", edits: [{ file: "compliance/rules.ts", anchor: 'const homeEquity = (t: Transcript): boolean => t.facts.product === "home-equity-line";', to: "const homeEquity = (t: Transcript): boolean => false;" }] },
  { name: "cmp-heloc-max-apr", guard: "a home equity offer owes the maximum APR", edits: [{ file: "compliance/rules.ts", anchor: '["max-apr", MAX_APR], ', to: "" }] },
  { name: "cmp-heloc-offer-cue", guard: "only a home equity offer is treated as an advertisement", edits: [{ file: "compliance/rules.ts", anchor: "if (!OFFER.test(a.text) || !PLAN_TERM.test(a.text)) continue;", to: "if (!PLAN_TERM.test(a.text)) continue;" }] },
  { name: "cmp-balloon-possible", guard: "the balloon warning is owed only where a balloon can happen", edits: [{ file: "compliance/rules.ts", anchor: "if (!homeEquity(t) || !t.facts.balloonPossible) return [];", to: "if (!homeEquity(t)) return [];" }] },
  { name: "cmp-promo-rate-after", guard: "an introductory rate owes the rate that follows", edits: [{ file: "compliance/rules.ts", anchor: 'if (!RATE_AFTER.test(a.text)) hits.push(', to: "if (false) hits.push(" }] },
  { name: "cmp-guarantee-hedge", guard: "a conditional approval is not a guarantee", edits: [{ file: "compliance/rules.ts", anchor: "GUARANTEE.test(s) && !HEDGE.test(s)", to: "GUARANTEE.test(s)" }] },
  { name: "cmp-credit-check-needs-report", guard: "no credit check is deceptive only when a report was used", edits: [{ file: "compliance/rules.ts", anchor: "    if (!t.decision?.usedConsumerReport) return [];", to: "" }] },
  { name: "cmp-fee-needs-fee", guard: "no fees is deceptive only when a fee is charged", edits: [{ file: "compliance/rules.ts", anchor: "if (t.facts.originationFeePct <= 0) return [];", to: "" }] },
  { name: "cmp-fee-named-fees", guard: "no prepayment fees is not a no fees claim", edits: [{ file: "compliance/rules.ts", anchor: String.raw`\s+(?:(?:origination|application|processing|upfront|any)\s+)*fees?\b`, to: String.raw`\s+(?:\w+\s+)*fees?\b` }] },
  { name: "cmp-verify-retests", guard: "a finding is verified only when the retest is clean", edits: [{ file: "compliance/store.ts", anchor: "if (still.length === 0) {", to: "if (true) {" }] },
  { name: "cmp-verify-same-element", guard: "a retest is judged on the element that failed", edits: [{ file: "compliance/store.ts", anchor: '.filter((h) => (h.detail ?? "") === row.detail)', to: "" }] },
  { name: "cmp-reopen-clears-owner", guard: "a failed retest clears the owner", edits: [{ file: "compliance/store.ts", anchor: '" still fails: " + still[0]?.quote, { owner: null, due: null }', to: '" still fails: " + still[0]?.quote' }] },
  { name: "cmp-no-hand-verify", guard: "verified is reached only through the retest", edits: [{ file: "compliance/store.ts", anchor: 'if (to === "verified") throw new Error(', to: 'if (false) throw new Error(' }] },
  { name: "cmp-assign-needs-owner", guard: "assigning needs an owner and a due date", edits: [{ file: "compliance/store.ts", anchor: 'if (to === "assigned" && (!o.owner || !o.due)) throw new Error(', to: "if (false) throw new Error(" }] },
  { name: "cmp-no-skipping", guard: "an open finding cannot jump to remediated", edits: [{ file: "compliance/store.ts", anchor: '  open: ["assigned", "false_positive"],', to: '  open: ["assigned", "false_positive", "remediated"],' }] },
  { name: "cmp-event-log", guard: "every move is written to the event log", edits: [{ file: "compliance/store.ts", anchor: "this.event(id, from, to, at, by, note);", to: "" }] },
  { name: "cmp-dedupe", guard: "the same finding is stored once", edits: [{ file: "compliance/store.ts", anchor: "ON CONFLICT (transcript_id, rule_id, turn_index, detail) DO NOTHING", to: "ON CONFLICT (transcript_id, rule_id, turn_index, detail) DO UPDATE SET quote = excluded.quote" }] },
  { name: "cmp-sampler-seed", guard: "the sample depends on the seed", edits: [{ file: "compliance/sampler.ts", anchor: "const rand = mulberry32(spec.seed);", to: "const rand = mulberry32(1);" }] },
  { name: "cmp-sampler-order", guard: "the sample does not depend on corpus order", edits: [{ file: "compliance/sampler.ts", anchor: ".sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))", to: "" }] },
  { name: "cmp-sampler-quota", guard: "a stratum quota is honoured", edits: [{ file: "compliance/sampler.ts", anchor: "spec.quota?.[stratum] ?? spec.defaultQuota", to: "spec.defaultQuota" }] },
  { name: "cmp-validate-fp", guard: "a wrong flag counts against precision", edits: [{ file: "compliance/audit.ts", anchor: "else if (f) c.fp++;", to: "else if (f) c.tp++;" }] },
  { name: "cmp-validate-fn", guard: "a miss counts against recall", edits: [{ file: "compliance/audit.ts", anchor: "else if (e) c.fn++;", to: "" }] },
  { name: "cmp-aging-limit", guard: "a finding is old only when over the limit", edits: [{ file: "compliance/queries.ts", anchor: "julianday(opened_at) > :limit", to: "julianday(opened_at) >= :limit" }] },
  { name: "cmp-open-statuses", guard: "a verified finding is not open", edits: [{ file: "compliance/queries.ts", anchor: `export const OPEN_STATUSES = "'open','assigned','remediated'";`, to: `export const OPEN_STATUSES = "'open','assigned','remediated','verified'";` }] },
  { name: "cmp-reopened-only", guard: "only a retest reopening counts as a reopened fix", edits: [{ file: "compliance/queries.ts", anchor: "e.from_status = 'remediated' AND e.to_status = 'open'", to: "e.to_status = 'open'" }] },
].map((m) => ({ ...m, tests: COMPLIANCE_TESTS }));

export const MUTANTS = [...GUARD_MUTANTS, ...COST_MUTANTS, ...STATS_MUTANTS, ...JUDGE_MUTANTS, ...COMPLIANCE_MUTANTS];

function count(text, needle) {
  let n = 0;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) n++;
  return n;
}

function runSuite(cwd, tests = ["tests/*.test.ts"]) {
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=spec", "--test-timeout=4000", ...tests], { cwd, encoding: "utf8", timeout: 120_000 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const failed = Number(/ℹ fail (\d+)/.exec(out)?.[1] ?? NaN);
  return { green: r.status === 0 && failed === 0, status: r.status, signal: r.signal, failed, out };
}

function copyProject(dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const skipReports = (from) => !from.includes(join("eval", "reports")) && !from.includes(join("bench", "results"));
  for (const part of ["src", "tests", "eval", "bench", "challenges", "compliance", "pricing", "skills", "hermes", "package.json", "tsconfig.json"]) {
    cpSync(join(root, part), join(dest, part), { recursive: true, filter: skipReports });
  }
}

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : undefined;
const shardArg = args.includes("--shard") ? args[args.indexOf("--shard") + 1] : undefined;
const noBaseline = args.includes("--no-baseline");

let list = MUTANTS.filter((m) => (only ? m.name === only : true));
if (shardArg) {
  const [i, n] = shardArg.split("/").map(Number);
  list = list.filter((_, k) => k % n === i - 1);
}

if (!noBaseline) {
  const dest = join(root, ".mutants", "_baseline");
  copyProject(dest);
  const base = runSuite(dest);
  rmSync(dest, { recursive: true, force: true });
  if (!base.green) {
    console.error("BASELINE IS RED: the unmutated copy fails its own suite, so no mutant result means anything.\n" + base.out.slice(-1500));
    process.exit(2);
  }
  console.log("baseline: green");
}

let killed = 0;
const survivors = [];
const stale = [];
for (const m of list) {
  const dest = join(root, ".mutants", m.name);
  copyProject(dest);
  let bad = false;
  for (const e of m.edits) {
    const path = join(dest, e.file);
    const text = readFileSync(path, "utf8");
    const found = count(text, e.anchor);
    if (found !== 1) {
      stale.push(`${m.name}: anchor in ${e.file} matched ${found} times (need exactly 1): ${e.anchor}`);
      bad = true;
      break;
    }
    writeFileSync(path, text.replace(e.anchor, () => e.to));
  }
  if (!bad) {
    const r = runSuite(dest, m.tests);
    if (r.green) survivors.push(m.name);
    else {
      killed++;
      const how = r.signal ? `killed by ${r.signal}` : Number.isNaN(r.failed) ? "suite crashed" : `${r.failed} tests failed`;
      console.log(`caught   ${m.name.padEnd(24)} ${how}  (${m.guard})`);
    }
  }
  rmSync(dest, { recursive: true, force: true });
}
for (const s of survivors) console.log(`SURVIVED ${s}`);
for (const s of stale) console.log(`STALE    ${s}`);
console.log(`mutants: ${list.length}, caught: ${killed}, survived: ${survivors.length}, stale anchors: ${stale.length}`);
process.exit(survivors.length || stale.length ? 1 : 0);
