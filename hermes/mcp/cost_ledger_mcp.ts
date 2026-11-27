// A small MCP server over stdio that lets any MCP client (Hermes Agent among them) ask the token
// cost ledger a question. Newline delimited JSON-RPC 2.0, the stdio transport of the Model Context
// Protocol: initialize, notifications/initialized, ping, tools/list and tools/call, nothing else.
// No dependency beyond the Node standard library and this repository's own cost code.
//
//   node hermes/mcp/cost_ledger_mcp.ts --ledger bench/results
import { createInterface } from "node:readline";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readLedgers } from "../../src/cost/ledger.ts";
import { loadPrices } from "../../src/cost/prices.ts";
import { buildReport, renderMarkdown } from "../../src/cost/report.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];

interface Rpc {
  jsonrpc: "2.0";
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

// COPY-OK: tool descriptions below are read by a model, they are not an app screen.
const TOOLS = [
  {
    name: "cost_report",
    description: "The monthly AI cost report as a Markdown table, one line per agent and task, at list price.",
    inputSchema: { type: "object", properties: { month: { type: "string", description: "YYYY-MM in UTC, for example 2026-11" } }, required: ["month"], additionalProperties: false },
  },
  {
    name: "top_costs",
    description: "The most expensive agent and task lines of a month, with their cost at list price.",
    inputSchema: {
      type: "object",
      properties: { month: { type: "string", description: "YYYY-MM in UTC" }, n: { type: "integer", minimum: 1, maximum: 20, description: "how many lines, default 3" } },
      required: ["month"],
      additionalProperties: false,
    },
  },
];

function ledgerPath(argv: string[]): string {
  const i = argv.indexOf("--ledger");
  return resolve(i >= 0 && argv[i + 1] ? (argv[i + 1] as string) : join(root, "bench", "results"));
}

export function callTool(name: string, args: Record<string, unknown>, ledger: string): { text: string; isError: boolean } {
  try {
    const month = args["month"];
    if (typeof month !== "string") return { text: "month is required, for example 2026-11", isError: true };
    const rep = buildReport(readLedgers([ledger]), loadPrices(join(root, "pricing", "prices.json")), month, 2);
    if (name === "cost_report") return { text: renderMarkdown(rep), isError: false };
    if (name === "top_costs") {
      const n = args["n"] === undefined ? 3 : Number(args["n"]);
      if (!Number.isInteger(n) || n < 1 || n > 20) return { text: "n must be a whole number from 1 to 20", isError: true };
      // the report groups by agent, so the global ranking is made here
      const top = [...rep.rows].sort((a, b) => b.costUsd - a.costUsd).slice(0, n).map((r, i) => `${i + 1}. ${r.agent} | ${r.task} | $${r.costUsd.toFixed(r.costUsd < 0.01 ? 6 : 4)} | ${r.calls} calls`);
      return { text: [`Top ${top.length} lines of ${month} by cost (list price):`, ...top].join("\n"), isError: false };
    }
    return { text: `unknown tool ${name}`, isError: true };
  } catch (err) {
    return { text: err instanceof Error ? err.message : String(err), isError: true };
  }
}

export function handle(msg: Rpc, ledger: string): object | undefined {
  const reply = (result: object): object => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
  const fail = (code: number, message: string): object => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  if (msg.method === undefined) return undefined;
  if (msg.id === undefined) return undefined; // a notification gets no answer
  switch (msg.method) {
    case "initialize": {
      const asked = typeof msg.params?.["protocolVersion"] === "string" ? (msg.params["protocolVersion"] as string) : "";
      return reply({
        protocolVersion: SUPPORTED.includes(asked) ? asked : (SUPPORTED[0] as string),
        capabilities: { tools: {} },
        serverInfo: { name: "cost-ledger", version: "0.1.0" },
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const name = msg.params?.["name"];
      if (typeof name !== "string" || !TOOLS.some((t) => t.name === name)) return fail(-32602, `unknown tool ${String(name)}`);
      const args = (msg.params?.["arguments"] ?? {}) as Record<string, unknown>;
      const out = callTool(name, args, ledger);
      return reply({ content: [{ type: "text", text: out.text }], isError: out.isError });
    }
    default:
      return fail(-32601, `method not found: ${msg.method}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ledger = ledgerPath(process.argv.slice(2));
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg: Rpc;
    try {
      msg = JSON.parse(line) as Rpc;
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n");
      return;
    }
    const out = handle(msg, ledger);
    if (out) process.stdout.write(JSON.stringify(out) + "\n");
  });
}
