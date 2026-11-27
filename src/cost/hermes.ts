import { existsSync, readFileSync } from "node:fs";
import { Ledger, readLedger } from "./ledger.ts";

// Hermes Agent keeps its own token counts for every session. `hermes sessions export --source cron
// --format jsonl <file>` writes them one session per line. This turns those rows into ledger rows,
// so what the agents cost to run lands in the same monthly report as everything else.
//
// In a Hermes row input_tokens does not include the cache reads, so the prompt is their sum.
// output_tokens is taken as it stands: Hermes prices the session from it alone, and a model's
// reasoning tokens are already billed inside it.

export interface HermesSession {
  id: string;
  model: string;
  started_at: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  api_call_count: number;
  estimated_cost_usd?: number | null;
}

export function parseHermesSessions(text: string): HermesSession[] {
  const out: HermesSession[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    let r: Record<string, unknown>;
    try {
      r = JSON.parse(line) as Record<string, unknown>;
    } catch {
      throw new Error(`session export line ${i + 1} is not valid`);
    }
    for (const k of ["input_tokens", "output_tokens", "cache_read_tokens", "api_call_count", "started_at"]) {
      if (typeof r[k] !== "number" || !(r[k] as number >= 0)) throw new Error(`session export line ${i + 1} has no usable ${k}`);
    }
    if (typeof r["id"] !== "string" || typeof r["model"] !== "string") throw new Error(`session export line ${i + 1} has no id or model`);
    out.push(r as unknown as HermesSession);
  });
  return out;
}

export interface ImportResult {
  added: number;
  skipped: number;
}

// Appends one row per session. A session whose id is already in the ledger file is skipped, so the
// import can run after every scheduled job without counting a session twice.
export function importHermes(sessionsPath: string, ledgerPath: string, who: { agent: string; task: string }): ImportResult {
  const sessions = parseHermesSessions(readFileSync(sessionsPath, "utf8"));
  const known = new Set(existsSync(ledgerPath) ? readLedger(ledgerPath).flatMap((r) => (r.ref ? [r.ref] : [])) : []);
  const ledger = new Ledger(ledgerPath);
  let added = 0;
  for (const s of sessions) {
    if (known.has(s.id)) continue;
    ledger.record({
      agent: who.agent,
      task: who.task,
      model: s.model,
      usage: { promptTokens: s.input_tokens + s.cache_read_tokens, completionTokens: s.output_tokens, cachedTokens: s.cache_read_tokens },
      ts: new Date(s.started_at * 1000).toISOString(),
      calls: Math.max(1, s.api_call_count),
      ref: s.id,
    });
    known.add(s.id);
    added++;
  }
  return { added, skipped: sessions.length + -added };
}
