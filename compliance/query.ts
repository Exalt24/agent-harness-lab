// LIFESPAN: permanent
// Runs one of the named queries in queries.ts against a findings file and prints the SQL with its rows:
//   node compliance/query.ts findings.db openBySeverity
import { existsSync } from "node:fs";
import { query, SQL } from "./queries.ts";
import type { QueryName } from "./queries.ts";
import { FindingsStore } from "./store.ts";

const [file, name] = process.argv.slice(2);
if (!file || !name || !Object.hasOwn(SQL, name)) {
  console.error(`usage: node compliance/query.ts <findings.db> <${Object.keys(SQL).join(" | ")}>`);
  process.exit(1);
}
// Opening a path that is not there would create an empty store and report no findings.
if (!existsSync(file)) {
  console.error(`no findings file at ${file}: run node compliance/run.ts --db ${file} first`);
  process.exit(1);
}
const store = new FindingsStore(file);
console.log(SQL[name as QueryName].replace(/\n\s+/g, "\n  "));
console.table(query(store, name as QueryName, { today: new Date().toISOString().slice(0, 10), limit: 14, run: 1 }));
store.close();
