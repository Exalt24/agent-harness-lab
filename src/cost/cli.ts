import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPrices } from "./prices.ts";
import { readLedgers } from "./ledger.ts";
import { importHermes } from "./hermes.ts";
import { buildReport, renderMarkdown, renderText } from "./report.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

function flags(args: string[], name: string): string[] {
  return args.flatMap((a, i) => (a === name && args[i + 1] !== undefined ? [args[i + 1]!] : []));
}

// COPY-OK: a command line usage text, not an app screen.
const USAGE = "usage: node src/cost/cli.ts report --ledger <file or folder> [--ledger ...] [--month YYYY-MM] [--task-depth N] [--prices <file>] [--format text|md|json] [--strict]";

// COPY-OK: a command line usage text, not an app screen.
const IMPORT_USAGE = "usage: node src/cost/cli.ts import-hermes --sessions <export.jsonl> --ledger <file.jsonl> --agent <name> --task <name>";

export function main(argv: string[]): number {
  const [cmd, ...args] = argv;
  if (cmd === "import-hermes") {
    const sessions = flag(args, "--sessions");
    const ledger = flag(args, "--ledger");
    const agent = flag(args, "--agent");
    const task = flag(args, "--task");
    if (!sessions || !ledger || !agent || !task) {
      console.error(IMPORT_USAGE);
      return 64;
    }
    const r = importHermes(sessions, ledger, { agent, task });
    console.log(`imported ${r.added} session(s), skipped ${r.skipped} already in the ledger`);
    return 0;
  }
  if (cmd !== "report") {
    console.error(USAGE);
    return 64;
  }
  const ledgerPaths = flags(args, "--ledger");
  if (ledgerPaths.length === 0) {
    console.error("--ledger <file or folder> is required");
    return 64;
  }
  const depth = flag(args, "--task-depth");
  const month = flag(args, "--month") ?? new Date().toISOString().slice(0, 7);
  const prices = loadPrices(flag(args, "--prices") ?? join(root, "pricing", "prices.json"));
  const rep = buildReport(readLedgers(ledgerPaths), prices, month, depth === undefined ? undefined : Number(depth));
  const format = flag(args, "--format") ?? "text";
  console.log(format === "md" ? renderMarkdown(rep) : format === "json" ? JSON.stringify(rep, null, 2) : renderText(rep));
  // With --strict a call the price table cannot price is a failure, so a scheduled job cannot report
  // a total that quietly leaves a model out.
  return args.includes("--strict") && Object.keys(rep.unpriced).length > 0 ? 2 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
