// LIFESPAN: permanent
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { main } from "../src/cost/cli.ts";
import { Ledger } from "../src/cost/ledger.ts";

const skill = readFileSync(join(import.meta.dirname, "..", "skills", "cost-report", "SKILL.md"), "utf8");

test("skill: has the front matter a Hermes skill needs, and a description that says when to use it", () => {
  const m = /^---\nname: cost-report\ndescription: (.+)\n---\n/.exec(skill);
  assert.ok(m, "front matter with name and description");
  assert.match(m[1]!, /Use for/);
});

test("skill: the command it tells the agent to run is accepted by the real CLI and exits 0 on a priced ledger", () => {
  const line = skill.split("\n").find((l) => l.trim().startsWith("node src/cost/cli.ts report"));
  assert.ok(line, "the skill shows the report command");
  const dir = mkdtempSync(join(tmpdir(), "skill-"));
  const lines: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  try {
    new Ledger(join(dir, "2026-11-a.jsonl")).record({ agent: "finance", task: "report/monthly/a", model: "gemini-2.5-flash-lite", usage: { promptTokens: 1000, completionTokens: 10, cachedTokens: 500 }, ts: "2026-11-05T00:00:00Z" });
    const args = line.trim().replace("<YYYY-MM>", "2026-11").replace("bench/results", dir).split(/\s+/).slice(2);
    assert.equal(main(args), 0);
    const out = lines.join("\n");
    assert.match(out, /^# Cost report 2026-11/);
    assert.match(out, /\| finance \| report\/monthly \| 1 \| 1,000 \| 500 \| 10 \|/);
  } finally {
    console.log = log;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("skill: it names the exit code for an unpriced model, which the CLI really returns under --strict", () => {
  assert.match(skill, /`2`: at least one model has no price/);
  const dir = mkdtempSync(join(tmpdir(), "skill2-"));
  const log = console.log;
  console.log = () => {};
  try {
    new Ledger(join(dir, "l.jsonl")).record({ agent: "a", task: "t/u/v", model: "not-in-the-table", usage: { promptTokens: 5, completionTokens: 1 }, ts: "2026-11-05T00:00:00Z" });
    assert.equal(main(["report", "--ledger", dir, "--month", "2026-11", "--strict"]), 2);
  } finally {
    console.log = log;
    rmSync(dir, { recursive: true, force: true });
  }
});
