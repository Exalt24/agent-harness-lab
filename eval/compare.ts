// LIFESPAN: permanent
// Usage:
//   node eval/compare.ts <report.json> [--cases a,b] [--configs x,y,z]
//   node eval/compare.ts <report.json> --agree <other-report.json> [--cases a,b]
// The first form compares every pair of configurations with a matched exact test and Holm adjusted
// p values. The second form reports how often two runs of the same grid agree, as Cohen's kappa.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { compareAll, runAgreement } from "./paired.ts";
import type { SavedTrial } from "./paired.ts";

const args = process.argv.slice(2);
const file = args[0] && !args[0].startsWith("--") ? args[0] : undefined;
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
if (!file) {
  console.error("usage: node eval/compare.ts <report.json> [--cases a,b] [--configs x,y] [--agree other.json]");
  process.exit(64);
}
const load = (path: string): SavedTrial[] => (JSON.parse(readFileSync(resolve(path), "utf8")) as { trials: SavedTrial[] }).trials;
const trials = load(file);
const cases = flag("--cases")?.split(",");
const other = flag("--agree");

if (other) {
  const r = runAgreement(trials, load(other), cases);
  const kappa = r.kappa === null ? "undefined (both runs gave one answer throughout)" : r.kappa.toFixed(2);
  const agree = r.agreement === null ? "n/a" : `${(r.agreement * 100).toFixed(0)}%`;
  console.log(`run agreement over ${r.items} matched scored trials: raw agreement ${agree}, Cohen's kappa ${kappa}`);
} else {
  const configs = flag("--configs")?.split(",") ?? [...new Set(trials.map((t) => t.config))];
  const rows = compareAll(trials, configs, cases);
  console.log(`matched by case and trial number${cases ? `, cases ${cases.join(", ")}` : ""}; ERROR pairs dropped`);
  console.log("A vs B | pairs | only A passed | only B passed | p (exact McNemar) | p (Holm, all pairs)");
  for (const r of rows) {
    console.log(`${r.a} vs ${r.b} | ${r.pairs} | ${r.onlyA} | ${r.onlyB} | ${r.p.toPrecision(2)} | ${r.pHolm.toPrecision(2)}`);
  }
}
