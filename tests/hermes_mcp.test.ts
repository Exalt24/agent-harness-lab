// LIFESPAN: permanent
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { callTool, handle } from "../hermes/mcp/cost_ledger_mcp.ts";

// A ledger line is one model call: the agent, task, model and the tokens the provider reported.
const rec = (agent: string, task: string, promptTokens: number, completionTokens: number): string =>
  JSON.stringify({ ts: "2026-11-10T00:00:00.000Z", agent, task, model: "gemini-2.5-flash", promptTokens, completionTokens, cachedTokens: 0 });

function ledgerDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mcp-ledger-"));
  writeFileSync(join(dir, "a.jsonl"), [rec("cheap-agent", "t/one", 1000, 100), rec("dear-agent", "t/two", 900000, 90000), rec("mid-agent", "t/three", 100000, 10000)].join("\n") + "\n");
  return dir;
}

test("mcp: initialize answers with the protocol version the client asked for, when it is one we speak", () => {
  const dir = ledgerDir();
  try {
    const r = handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, dir) as { result: { protocolVersion: string; capabilities: object } };
    assert.equal(r.result.protocolVersion, "2025-03-26");
    assert.deepEqual(r.result.capabilities, { tools: {} });
    const other = handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }, dir) as { result: { protocolVersion: string } };
    assert.equal(other.result.protocolVersion, "2025-06-18");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: a notification gets no answer and an unknown method is a JSON-RPC error", () => {
  const dir = ledgerDir();
  try {
    assert.equal(handle({ jsonrpc: "2.0", method: "notifications/initialized" }, dir), undefined);
    const r = handle({ jsonrpc: "2.0", id: 7, method: "resources/list" }, dir) as { error: { code: number } };
    assert.equal(r.error.code, -32601);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: tools/list names both tools with a required month", () => {
  const r = handle({ jsonrpc: "2.0", id: 3, method: "tools/list" }, "unused") as { result: { tools: { name: string; inputSchema: { required: string[] } }[] } };
  assert.deepEqual(r.result.tools.map((t) => t.name), ["cost_report", "top_costs"]);
  for (const t of r.result.tools) assert.deepEqual(t.inputSchema.required, ["month"]);
});

test("mcp: top_costs ranks across agents by cost, not by the order the report groups them", () => {
  const dir = ledgerDir();
  try {
    const out = callTool("top_costs", { month: "2026-11", n: 2 }, dir);
    assert.equal(out.isError, false);
    const lines = out.text.split("\n");
    assert.match(lines[1] as string, /^1\. dear-agent \| t\/two \|/);
    assert.match(lines[2] as string, /^2\. mid-agent \| t\/three \|/);
    assert.equal(lines.length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: cost_report returns the Markdown table and bad input is a tool error, not a crash", () => {
  const dir = ledgerDir();
  try {
    const rep = callTool("cost_report", { month: "2026-11" }, dir);
    assert.match(rep.text, /^# Cost report 2026-11/);
    assert.match(rep.text, /\| TOTAL \|/);
    assert.equal(callTool("cost_report", {}, dir).isError, true);
    assert.equal(callTool("cost_report", { month: "11-2026" }, dir).isError, true);
    assert.equal(callTool("top_costs", { month: "2026-11", n: 0 }, dir).isError, true);
    assert.equal(callTool("top_costs", { month: "2026-11", n: 21 }, dir).isError, true);
    assert.equal(callTool("cost_report", { month: "2026-11" }, join(dir, "missing")).isError, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mcp: over stdio, one JSON line per request in and per answer out, a bad line gets a parse error", async () => {
  const dir = ledgerDir();
  const child = spawn(process.execPath, ["hermes/mcp/cost_ledger_mcp.ts", "--ledger", dir], { stdio: ["pipe", "pipe", "inherit"] });
  try {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n");
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    child.stdin.write("not json\n");
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "top_costs", arguments: { month: "2026-11", n: 1 } } }) + "\n");
    const lines: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no answers in 20 s")), 20000);
      let buf = "";
      child.stdout.on("data", (d: Buffer) => {
        buf += d.toString();
        const parts = buf.split("\n");
        buf = parts.pop() as string;
        lines.push(...parts.filter(Boolean));
        if (lines.length >= 3) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const parsed = lines.map((l) => JSON.parse(l) as { id: number | null; result?: { content?: { text: string }[] }; error?: { code: number } });
    assert.equal(parsed[0]?.id, 1);
    assert.equal(parsed[1]?.error?.code, -32700);
    assert.equal(parsed[2]?.id, 2);
    assert.match(parsed[2]?.result?.content?.[0]?.text ?? "", /^Top 1 lines of 2026-11/);
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
