import { readFileSync, writeFileSync } from "node:fs";
import { sameValue } from "./fixtures/rng.ts";
import { score } from "./runtime.ts";

// Re-scores the saved answers of a result file with the current scoring rule and rebuilds the quality
// numbers from them. Tokens and dollars are not touched, because no model is called. The file is
// marked, so the README can say a run was re-scored and why. Usage: node bench/rescore.ts <file...>
// COPY-OK: every string in this file is a log line or a file note, not app screen text.

interface Trial {
  expected: string;
  answer: string;
  correct: boolean;
  [k: string]: unknown;
}

const count = (ts: Trial[]): number => ts.filter((t) => t.correct).length;
const qual = (ts: Trial[]): ReturnType<typeof score> => score(count(ts), ts.length);

function rescoreTrials(trials: Trial[]): number {
  let changed = 0;
  for (const t of trials) {
    const now = sameValue(t.expected, t.answer);
    if (now !== t.correct) changed++;
    t.correct = now;
  }
  return changed;
}

export const RESCORE_NOTE = "Answers re-scored once with the final rule: a number followed by a unit such as '9 days' counts and a second number does not. No model was called again.";

export function rescore(data: any, note: string): number {
  let changed = 0;
  if (Array.isArray(data.runs)) {
    for (const run of data.runs) {
      changed += rescoreTrials(run.trials);
      for (const layout of Object.keys(run.variants)) {
        run.variants[layout].quality = qual(run.trials.filter((t: Trial) => t["layout"] === layout));
      }
    }
  } else if (data.variants?.["full"]) {
    changed += rescoreTrials(data.trials);
    for (const name of Object.keys(data.variants)) {
      const own: Trial[] = data.trials.filter((t: Trial) => t["variant"] === name);
      data.variants[name].quality = qual(own);
      for (const p of ["early", "middle", "late"]) data.variants[name].byPosition[p] = qual(own.filter((t) => t["position"] === p));
    }
  } else if (data.variants?.["premium-only"]) {
    changed += rescoreTrials(data.trials);
    for (const name of Object.keys(data.variants)) {
      const own: Trial[] = data.trials.filter((t: Trial) => t["variant"] === name);
      const v = data.variants[name];
      v.quality = qual(own);
      v.errorRate = (own.length + -count(own)) / own.length;
      v.plainTasks = qual(own.filter((t) => t["hard"] === false));
      v.hardTasks = qual(own.filter((t) => t["hard"] === true));
      v.acceptedFromCheapButWrong = own.filter((t) => t["tier"] === "cheap" && !t.correct).length;
    }
  } else {
    throw new Error("not a result file this script knows");
  }
  data.rescored = note;
  return changed;
}

if (process.argv[1] && process.argv[1].endsWith("rescore.ts")) {
  for (const file of process.argv.slice(2)) {
    const data = JSON.parse(readFileSync(file, "utf8"));
    const changed = rescore(data, RESCORE_NOTE);
    writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
    console.log(`${file}: ${changed} trial scores changed`);
  }
}
