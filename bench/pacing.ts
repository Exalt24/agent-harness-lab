import { ModelError } from "../src/model.ts";
import type { ChatOptions, ChatResult, Message, ModelClient, ToolSpec } from "../src/model.ts";

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// "Please try again in 8m5.568s" or "Please retry in 15h16.02s" becomes seconds. Null when the
// message names no wait.
export function waitSeconds(message: string): number | null {
  const m = /(?:try again|retry) in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?/i.exec(message);
  if (!m || (m[1] === undefined && m[2] === undefined && m[3] === undefined)) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

// A wait longer than this is a daily quota. The run stops and says so instead of sleeping for hours.
export const LONGEST_WAIT_SECONDS = 1200;

export interface PacingOptions {
  gapMs: number;
  maxAttempts?: number;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
}

// Spaces calls apart and retries what a provider asks a client to retry: a 429 that names a short
// wait, a 503 and transport trouble. A failed attempt returns no usage, so it never reaches the ledger.
export class PacedClient implements ModelClient {
  private last = 0;
  private readonly inner: ModelClient;
  private readonly gapMs: number;
  private readonly maxAttempts: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  // How long the last call that succeeded took, waits for the gap and for a retry not counted.
  lastCallMs = 0;
  constructor(inner: ModelClient, opts: PacingOptions) {
    this.inner = inner;
    this.gapMs = opts.gapMs;
    this.maxAttempts = opts.maxAttempts ?? 7;
    this.sleepFn = opts.sleepFn ?? sleep;
    this.nowFn = opts.nowFn ?? Date.now;
  }

  async chat(messages: Message[], tools: ToolSpec[], options: ChatOptions): Promise<ChatResult> {
    for (let attempt = 1; ; attempt++) {
      const wait = this.last + this.gapMs - Date.now();
      if (wait > 0) await this.sleepFn(wait);
      this.last = Date.now();
      const began = this.nowFn();
      try {
        const res = await this.inner.chat(messages, tools, options);
        this.lastCallMs = this.nowFn() - began;
        return res;
      } catch (err) {
        if (!(err instanceof ModelError) || attempt >= this.maxAttempts) throw err;
        if (err.kind === "http" && err.status === 429) {
          const secs = waitSeconds(err.message);
          if (secs !== null && secs > LONGEST_WAIT_SECONDS) throw err;
          await this.sleepFn((secs ?? 20) * 1000 + 500);
        } else if (err.retryable) {
          await this.sleepFn(3000 * 2 ** (attempt - 1));
        } else throw err;
      }
    }
  }
}
