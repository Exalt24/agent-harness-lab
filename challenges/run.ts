// node challenges/run.ts                      checks every challenge: reference passes, every wrong solution fails
// node challenges/run.ts --prompt <id>        prints the text a model is given
// node challenges/run.ts --answer <id> <file> scores a solution file whose default export is the function
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { challenges } from "./index.ts";
import { clean, failing, verify } from "./harness.ts";

const args = process.argv.slice(2);

function find(id: string | undefined) {
  const c = challenges.find((x) => x.id === id);
  if (!c) {
    console.error(`unknown challenge ${id}; choose one of ${challenges.map((x) => x.id).join(", ")}`);
    process.exit(2);
  }
  return c;
}

function row(cells: string[]): string {
  return cells.join("  ");
}

if (args[0] === "--prompt") {
  console.log(find(args[1]).prompt);
} else if (args[0] === "--answer") {
  const c = find(args[1]);
  const file = args[2];
  if (!file) {
    console.error("usage: node challenges/run.ts --answer <id> <file>");
    process.exit(2);
  }
  const mod = await import(pathToFileURL(resolve(file)).href);
  const failed = failing(c, mod.default);
  console.log(`${c.id}: ${c.cases.length - failed.length} of ${c.cases.length} cases pass`);
  for (const name of failed) console.log(`  fails: ${name}`);
  process.exit(failed.length === 0 ? 0 : 1);
} else {
  let ok = true;
  console.log(row(["challenge".padEnd(18), "cases", "wrong", "reference", "survivors", "misses"]));
  for (const c of challenges) {
    const v = verify(c);
    ok = ok && clean(v);
    console.log(
      row([
        v.id.padEnd(18),
        String(v.cases).padStart(5),
        String(v.wrong).padStart(5),
        (v.referenceFailures.length === 0 ? "passes" : "FAILS").padStart(9),
        String(v.survivors.length).padStart(9),
        String(v.misses.length).padStart(6),
      ]),
    );
    for (const s of v.survivors) console.log(`  survivor: ${s}`);
    for (const m of v.misses) console.log(`  miss: ${m}`);
    for (const r of v.referenceFailures) console.log(`  reference fails: ${r}`);
  }
  process.exit(ok ? 0 : 1);
}
