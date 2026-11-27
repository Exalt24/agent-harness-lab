// LIFESPAN: permanent
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildHandbook, HANDBOOK_INSTRUCTIONS } from "../bench/fixtures/handbook.ts";
import { buildHistory } from "../bench/fixtures/history.ts";
import { sameValue } from "../bench/fixtures/rng.ts";
import { buildTasks } from "../bench/fixtures/tasks.ts";
import { estimateTokens } from "../src/context.ts";

test("scoring: the same value in a different dress matches, a different value does not", () => {
  assert.ok(sameValue("31.83", "$31.83"));
  assert.ok(sameValue("31.83", " 31.83. "));
  assert.ok(sameValue("21", "21.0"));
  assert.ok(sameValue("Rosa", "rosa"));
  assert.ok(sameValue("12:00", "12:00"));
  assert.ok(!sameValue("31.83", "31.38"));
  assert.ok(!sameValue("21", "210"));
  assert.ok(!sameValue("Rosa", "Rosa Lim"));
  assert.ok(!sameValue("21", ""));
});

test("scoring: a unit after the value is fine, a second number or a different value is not", () => {
  assert.ok(sameValue("241.13", "241.13 dollars"));
  assert.ok(sameValue("9", "9 days"));
  assert.ok(sameValue("1234.50", "$1,234.50"));
  assert.ok(!sameValue("9", "9 or 10 days"));
  assert.ok(!sameValue("9", "ticket T-15: 9 days"));
  assert.ok(!sameValue("9", "None."));
  assert.ok(!sameValue("9", "No delivery was promised for ticket T-15."));
  assert.ok(!sameValue("12:00", "12:05"));
  assert.ok(!sameValue("Rosa", "Rosa or Lia"));
});

test("handbook: rebuilds identically from its seed, differs for another, and is long enough to cache", () => {
  assert.deepEqual(buildHandbook(11), buildHandbook(11));
  assert.notEqual(buildHandbook(11).text, buildHandbook(12).text);
  assert.ok(estimateTokens(buildHandbook().text) > 4000, "well over the smallest cacheable prompt");
});

test("handbook: the instruction says to answer with the value, because a bare 'the number' was read as the clause number", () => {
  assert.match(HANDBOOK_INSTRUCTIONS, /not the clause number/);
});

test("handbook: every question has exactly one clause that answers it and the expected value is in it", () => {
  const b = buildHandbook();
  assert.equal(b.questions.length, 30);
  for (const q of b.questions) {
    const m = /What is the (.+) in (\w+) for the (.+) product line\?/.exec(q.text)!;
    const hits = b.text.split("\n").filter((l) => l.includes(`For the ${m[3]} product line, the ${m[1]} is `));
    assert.equal(hits.length, 1, q.id);
    assert.match(hits[0]!, new RegExp(`is ${q.expected} ${m[2]}\\.`));
  }
});

test("history: rebuilds from its seed, holds the facts each question asks for, and spreads questions over the log", () => {
  assert.deepEqual(buildHistory(1), buildHistory(1));
  const h = buildHistory(2);
  assert.equal(h.messages.length, 1 + 30 * 2);
  assert.equal(h.questions.length, 12);
  for (const pos of ["early", "middle", "late"] as const) assert.equal(h.questions.filter((q) => q.position === pos).length, 4);
  for (const q of h.questions) {
    const id = /ticket (T-\d\d)/.exec(q.text)![1]!;
    const own = h.messages.filter((m) => m.content.includes(id)).map((m) => m.content).join(" ");
    assert.ok(own.includes(q.expected), `${q.id} expects ${q.expected} in ${id}`);
    const band = q.ticket <= 10 ? "early" : q.ticket <= 20 ? "middle" : "late";
    assert.equal(q.position, band);
  }
});

test("tasks: 32 tasks, half hard, ids unique, every expected answer fits its own format", () => {
  const t = buildTasks();
  assert.equal(t.length, 32);
  assert.equal(t.filter((x) => x.hard).length, 16);
  assert.equal(new Set(t.map((x) => x.id)).size, 32);
  for (const x of t) assert.match(x.expected, x.format, x.id);
  assert.deepEqual(buildTasks(5), buildTasks(5));
  assert.notDeepEqual(buildTasks(5).map((x) => x.prompt), buildTasks(6).map((x) => x.prompt));
});

test("tasks: a total is recomputed from its own prompt and a refund case follows the policy it states", () => {
  for (const x of buildTasks().filter((y) => y.kind === "total")) {
    const lines = [...x.prompt.matchAll(/(\d+) x \w+ at (\d+)\.(\d\d) dollars each/g)];
    const ship = /flat (\d+)\.(\d\d) dollars/.exec(x.prompt)!;
    const cents = lines.reduce((a, m) => a + Number(m[1]) * (Number(m[2]) * 100 + Number(m[3])), 0) + Number(ship[1]) * 100 + Number(ship[2]);
    assert.equal(x.expected, `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`, x.id);
  }
  for (const x of buildTasks().filter((y) => y.kind === "refund")) {
    const m = /(\d+) x \w+ at (\d+)\.(\d\d) dollars each, coupon (\d+) percent, (opened|unopened), (defective|not defective), shipping paid (\d+)\.(\d\d)/.exec(x.prompt)!;
    const afterCoupon = Math.round((Number(m[1]) * (Number(m[2]) * 100 + Number(m[3])) * (100 - Number(m[4]))) / 100);
    const defective = m[6] === "defective";
    const fee = m[5] === "opened" && !defective ? Math.round((afterCoupon * 15) / 100) : 0;
    const cents = afterCoupon - fee + (defective ? Number(m[7]) * 100 + Number(m[8]) : 0);
    assert.equal(x.expected, `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`, x.id);
  }
});

test("tasks: each seating puzzle has exactly one arrangement that satisfies its clues, and it names the expected person", () => {
  for (const x of buildTasks().filter((y) => y.kind === "seating")) {
    const people = /seat 1 on the far left\. ([\w, ]+) each have one seat/.exec(x.prompt)![1]!.split(", ");
    const clues = x.prompt.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
    const perms = (xs: number[]): number[][] => (xs.length <= 1 ? [xs] : xs.flatMap((a, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [a, ...p])));
    const seatOf = (arr: number[], name: string) => arr.indexOf(people.indexOf(name));
    const ok = (arr: number[], c: string): boolean => {
      let m: RegExpExecArray | null;
      if ((m = /^(\w+) is not in seat (\d)\.$/.exec(c))) return seatOf(arr, m[1]!) !== Number(m[2]) - 1;
      if ((m = /^(\w+) is in seat (\d)\.$/.exec(c))) return seatOf(arr, m[1]!) === Number(m[2]) - 1;
      if ((m = /^(\w+) sits somewhere to the left of (\w+)\.$/.exec(c))) return seatOf(arr, m[1]!) < seatOf(arr, m[2]!);
      if ((m = /^(\w+) and (\w+) sit in neighbouring seats\.$/.exec(c))) return Math.abs(seatOf(arr, m[1]!) - seatOf(arr, m[2]!)) === 1;
      throw new Error(`unparsed clue ${c}`);
    };
    const solutions = perms([0, 1, 2, 3]).filter((arr) => clues.every((c) => ok(arr, c)));
    assert.equal(solutions.length, 1, x.id);
    const seat = Number(/Who sits in seat (\d)/.exec(x.prompt)![1]) - 1;
    assert.equal(people[solutions[0]![seat]!], x.expected, x.id);
  }
});

test("tasks: a schedule answer is the longest chain of prerequisites from 09:00", () => {
  for (const x of buildTasks().filter((y) => y.kind === "schedule")) {
    const rows = [...x.prompt.matchAll(/Task (\w) takes (\d+) minutes and (has no prerequisite|can only start after ([A-Z and]+) finish)/g)];
    const finish = new Map<string, number>();
    for (const r of rows) {
      const deps = r[4] ? r[4].split(" and ") : [];
      finish.set(r[1]!, Math.max(0, ...deps.map((d) => finish.get(d)!)) + Number(r[2]));
    }
    const end = 9 * 60 + Math.max(...finish.values());
    assert.equal(x.expected, `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`, x.id);
  }
});
