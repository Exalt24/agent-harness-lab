import { join } from "node:path";
import { ESCALATE_TOKEN, looksComplex, routeTask } from "../src/techniques/router.ts";
import { sameValue } from "./fixtures/rng.ts";
import { buildTasks } from "./fixtures/tasks.ts";
import { CHEAP_MODEL, limited, makeBench, OPTIONS, PREMIUM_MODEL, RESULTS, score, today, totalOf, writeResult } from "./runtime.ts";

// Technique 3: routing. 32 tasks (16 plain, 16 that need several steps) run four ways: everything on
// the premium model, everything on the cheap model, cheap first with an escalation rule, and a
// classifier that sends prompts that look complex straight to premium plus the same escalation rule.
// Cost is every call made for the task, escalations included.

const SYSTEM = "You are a support operations assistant. Think carefully and give only the final answer in the format asked.";

export interface RoutingOptions {
  variants: string[];
  tag: string;
}

export const ALL_VARIANTS = ["premium-only", "cheap-only", "cascade", "classifier-cascade"] as const;

export async function runRouting(opts: RoutingOptions = { variants: [...ALL_VARIANTS], tag: "run" }): Promise<string> {
  const tasks = limited(buildTasks());
  const ledgerPath = join(RESULTS, `${today()}-routing-${opts.tag}.ledger.jsonl`);
  const bench = makeBench(ledgerPath, 1200);
  const trials: Record<string, unknown>[] = [];
  const names = ALL_VARIANTS.filter((v) => opts.variants.includes(v));
  for (const t of tasks) {
    for (const name of names) {
      const task = `routing-${opts.tag}/${name}/${t.id}`;
      const cheap = bench.client(CHEAP_MODEL, "routing-bench", task);
      const premium = bench.client(PREMIUM_MODEL, "routing-bench", task);
      let answer: string;
      let tier: string;
      let escalated = false;
      let reason: string | null = null;
      if (name === "premium-only" || name === "cheap-only") {
        const c = name === "premium-only" ? premium : cheap;
        const res = await c.chat([{ role: "system", content: SYSTEM }, { role: "user", content: t.prompt }], [], OPTIONS);
        answer = res.message.trim();
        tier = name === "premium-only" ? "premium" : "cheap";
      } else {
        const o = await routeTask(
          { id: t.id, prompt: t.prompt, format: t.format },
          { cheap, premium, options: OPTIONS, system: SYSTEM, useClassifier: name === "classifier-cascade" },
        );
        answer = o.answer;
        tier = o.tier;
        escalated = o.escalated;
        reason = o.reason;
      }
      trials.push({
        variant: name,
        id: t.id,
        kind: t.kind,
        hard: t.hard,
        expected: t.expected,
        answer: answer.slice(0, 80),
        tier,
        escalated,
        reason,
        correct: sameValue(t.expected, answer),
      });
    }
    process.stdout.write(".");
  }
  console.log();
  const rec = bench.ledger.records();
  const variants: Record<string, unknown> = {};
  for (const name of names) {
    const mine = rec.filter((r) => r.task.startsWith(`routing-${opts.tag}/${name}/`));
    const own = trials.filter((t) => t["variant"] === name);
    const wrong = own.filter((t) => t["correct"] !== true);
    const split = (hard: boolean) => {
      const sub = own.filter((t) => t["hard"] === hard);
      return score(sub.filter((t) => t["correct"] === true).length, sub.length);
    };
    const totals = totalOf(mine, bench.prices);
    variants[name] = {
      totals,
      costPerTaskUsd: totals.costUsd / own.length,
      quality: score(own.length - wrong.length, own.length),
      errorRate: wrong.length / own.length,
      plainTasks: split(false),
      hardTasks: split(true),
      sentToPremium: own.filter((t) => t["tier"] === "premium").length,
      escalatedAfterCheap: own.filter((t) => t["escalated"] === true).length,
      acceptedFromCheapButWrong: own.filter((t) => t["tier"] === "cheap" && t["correct"] !== true).length,
    };
  }
  const cls = tasks.map((t) => ({ hard: t.hard, says: looksComplex(t.prompt) }));
  return writeResult(`routing-${opts.tag}`, {
    technique: "model routing with an escalation rule",
    cheapModel: CHEAP_MODEL,
    premiumModel: PREMIUM_MODEL,
    escalateToken: ESCALATE_TOKEN,
    tasks: tasks.length,
    classifierOnTheseTasks: {
      hardCalledComplex: cls.filter((c) => c.hard && c.says).length,
      hardTotal: cls.filter((c) => c.hard).length,
      plainCalledComplex: cls.filter((c) => !c.hard && c.says).length,
      plainTotal: cls.filter((c) => !c.hard).length,
    },
    variants,
    trials,
  });
}
