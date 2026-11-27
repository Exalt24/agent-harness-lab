import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ChatOptions, ChatResult, Message, ModelClient, ToolSpec, Usage } from "../model.ts";

// One model call. Tokens are what the provider reported for that call. There is no dollar figure in
// the record on purpose: cost is computed from the tokens and the price table when a report is
// built, so correcting a price corrects the history too.
export interface UsageRecord {
  ts: string;
  agent: string;
  task: string;
  model: string;
  promptTokens: number;
  cachedTokens: number;
  completionTokens: number;
  // Present when one row stands for several calls, such as a whole agent session. Absent means one call.
  calls?: number;
  // An id from the system the row came from, so an import can skip what it already holds.
  ref?: string;
}

export interface RecordInput {
  agent: string;
  task: string;
  model: string;
  usage: Usage;
  ts?: string;
  calls?: number;
  ref?: string;
}

// An append-only JSON Lines file, or memory only when no path is given.
export class Ledger {
  private readonly path: string | undefined;
  private readonly mem: UsageRecord[] = [];
  constructor(path?: string) {
    this.path = path;
  }

  record(input: RecordInput): UsageRecord {
    const rec: UsageRecord = {
      ts: input.ts ?? new Date().toISOString(),
      agent: input.agent,
      task: input.task,
      model: input.model,
      promptTokens: input.usage.promptTokens,
      cachedTokens: input.usage.cachedTokens ?? 0,
      completionTokens: input.usage.completionTokens,
      ...(input.calls !== undefined ? { calls: input.calls } : {}),
      ...(input.ref !== undefined ? { ref: input.ref } : {}),
    };
    this.mem.push(rec);
    // COPY-OK: a file line written for a program to read, not screen text.
    if (this.path) appendFileSync(this.path, JSON.stringify(rec) + "\n");
    return rec;
  }

  records(): UsageRecord[] {
    return [...this.mem];
  }
}

export function readLedger(path: string): UsageRecord[] {
  if (!existsSync(path)) throw new Error(`ledger file not found: ${path}`);
  const out: UsageRecord[] = [];
  const lines = readFileSync(path, "utf8").split("\n");
  lines.forEach((line, i) => {
    if (line.trim() === "") return;
    let r: UsageRecord;
    try {
      r = JSON.parse(line) as UsageRecord;
    } catch {
      throw new Error(`${path} line ${i + 1} is not valid`);
    }
    for (const k of ["ts", "agent", "task", "model"] as const) {
      if (typeof r[k] !== "string") throw new Error(`${path} line ${i + 1} has no ${k}`);
    }
    for (const k of ["promptTokens", "cachedTokens", "completionTokens"] as const) {
      if (!Number.isFinite(r[k]) || r[k] < 0) throw new Error(`${path} line ${i + 1} has a bad ${k}`);
    }
    if (r.calls !== undefined && !(Number.isInteger(r.calls) && r.calls >= 1)) throw new Error(`${path} line ${i + 1} has a bad calls`);
    out.push(r);
  });
  return out;
}

// Wraps any ModelClient so every call that returns lands in the ledger under an agent and a task.
// A call that throws reported no tokens, so it records nothing.
export class MeteredClient implements ModelClient {
  private task: string;
  private readonly inner: ModelClient;
  private readonly ledger: Ledger;
  private readonly who: { agent: string; task: string; model: string };
  constructor(inner: ModelClient, ledger: Ledger, who: { agent: string; task: string; model: string }) {
    this.inner = inner;
    this.ledger = ledger;
    this.who = who;
    this.task = who.task;
  }

  setTask(task: string): void {
    this.task = task;
  }

  async chat(messages: Message[], tools: ToolSpec[], options: ChatOptions): Promise<ChatResult> {
    const res = await this.inner.chat(messages, tools, options);
    this.ledger.record({ agent: this.who.agent, task: this.task, model: this.who.model, usage: res.usage });
    return res;
  }
}

// A path can be one ledger file or a folder of them. A folder is read in name order, so a month kept
// as one file per day reads the same as one big file.
export function readLedgers(paths: string[]): UsageRecord[] {
  const files = paths.flatMap((p) => {
    if (!existsSync(p)) throw new Error(`ledger path not found: ${p}`);
    if (!statSync(p).isDirectory()) return [p];
    const inside = readdirSync(p).filter((f) => f.endsWith(".jsonl")).sort();
    if (inside.length === 0) throw new Error(`no .jsonl ledger files in ${p}`);
    return inside.map((f) => join(p, f));
  });
  return files.flatMap((f) => readLedger(f));
}
