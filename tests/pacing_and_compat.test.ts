// LIFESPAN: permanent
import assert from "node:assert/strict";
import { test } from "node:test";
import { LONGEST_WAIT_SECONDS, PacedClient, waitSeconds } from "../bench/pacing.ts";
import { ModelError, script, ScriptedModel } from "../src/model.ts";
import { OpenAICompatClient, parseCompletion } from "../src/openai_compat.ts";

const OPTS = { numCtx: 0, timeoutMs: 1000 };

test("wait: minutes and seconds, hours, plain seconds, and a message that names no wait", () => {
  assert.equal(waitSeconds("Rate limit reached. Please try again in 8m5.568s. Need more tokens?"), 8 * 60 + 5.568);
  assert.equal(waitSeconds("Please try again in 16.8975s."), 16.8975);
  assert.equal(waitSeconds("Please retry in 15h16.02851088s."), 15 * 3600 + 16.02851088);
  assert.equal(waitSeconds("Please try again in 2m."), 120);
  assert.equal(waitSeconds("bad request"), null);
});

// A scripted model that fails with a given error a number of times, then answers.
function failing(errors: ModelError[]): ScriptedModel {
  return new ScriptedModel([...errors.map((e) => (e.status ? script.http(e.status) : script.transport())), script.text("ok")]);
}

function pace(inner: ScriptedModel, slept: number[], maxAttempts?: number): PacedClient {
  return new PacedClient(inner, { gapMs: 0, ...(maxAttempts ? { maxAttempts } : {}), sleepFn: async (ms) => void slept.push(ms) });
}

test("pacing: a 503 is retried with growing waits and the call finally succeeds", async () => {
  const slept: number[] = [];
  const inner = failing([new ModelError("http", "x", 503), new ModelError("http", "x", 503)]);
  const r = await pace(inner, slept).chat([], [], OPTS);
  assert.equal(r.message, "ok");
  assert.equal(inner.calls.length, 3);
  assert.deepEqual(slept.filter((s) => s >= 3000), [3000, 6000]);
});

test("pacing: a 4xx other than 429 is not retried", async () => {
  const slept: number[] = [];
  const inner = failing([new ModelError("http", "bad", 400)]);
  await assert.rejects(pace(inner, slept).chat([], [], OPTS), /HTTP 400/);
  assert.equal(inner.calls.length, 1);
});

test("pacing: a 429 that names a short wait sleeps that long, a daily quota stops the run", async () => {
  // ScriptedModel cannot carry a message, so use a tiny model that throws the real text.
  const throwing = (msg: string, times: number) => {
    let n = 0;
    return {
      calls: 0,
      async chat() {
        this.calls++;
        if (n++ < times) throw new ModelError("http", msg, 429);
        return { message: "ok", toolCalls: [], usage: { promptTokens: 1, completionTokens: 1 }, finishReason: "stop" as const };
      },
    };
  };
  const slept: number[] = [];
  const short = throwing("HTTP 429: Please try again in 12.5s.", 1);
  await new PacedClient(short, { gapMs: 0, sleepFn: async (ms) => void slept.push(ms) }).chat([], [], OPTS);
  assert.deepEqual(slept, [13000]);
  const daily = throwing(`HTTP 429: Please retry in ${Math.ceil(LONGEST_WAIT_SECONDS / 3600) + 10}h5s.`, 5);
  await assert.rejects(new PacedClient(daily, { gapMs: 0, sleepFn: async () => {} }).chat([], [], OPTS), /429/);
  assert.equal(daily.calls, 1, "no retry once the wait is hours long");
});

test("pacing: gives up after the attempt limit and shows the last error", async () => {
  const inner = failing(Array.from({ length: 5 }, () => new ModelError("http", "x", 503)));
  await assert.rejects(pace(inner, [], 3).chat([], [], OPTS), /HTTP 503/);
  assert.equal(inner.calls.length, 3);
});

test("openai compat: cached tokens come from prompt_tokens_details, absent when the provider says nothing", () => {
  const withCache = parseCompletion({ choices: [{ message: { content: "7" }, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 512 } } });
  assert.deepEqual(withCache.usage, { promptTokens: 900, completionTokens: 40, cachedTokens: 512 });
  const without = parseCompletion({ choices: [{ message: { content: "7" } }], usage: { prompt_tokens: 10, completion_tokens: 2 } });
  assert.equal(without.usage.cachedTokens, undefined);
  assert.equal(parseCompletion({ choices: [{ message: { content: "" }, finish_reason: "length" }] }).finishReason, "length");
});

test("openai compat: the key goes in the Authorization header, reasoning effort and temperature 0 are sent, tools are refused", async () => {
  let seen: { url?: string; init?: RequestInit } = {};
  const fetchImpl = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }));
  }) as unknown as typeof fetch;
  const c = new OpenAICompatClient("m", { apiKey: "SECRET", baseUrl: "https://api.example.test/v1", reasoningEffort: "low", fetchImpl });
  await c.chat([{ role: "user", content: "hi" }], [], { temperature: 0, numCtx: 0, timeoutMs: 1000 });
  assert.equal(seen.url, "https://api.example.test/v1/chat/completions");
  assert.equal((seen.init!.headers as Record<string, string>)["authorization"], "Bearer SECRET");
  const body = JSON.parse(String(seen.init!.body));
  assert.equal(body.temperature, 0);
  assert.equal(body.reasoning_effort, "low");
  assert.throws(() => c.buildBody([{ role: "user", content: "x" }], [{ name: "t", description: "d", parameters: {} }], OPTS), /plain chat only/);
  assert.equal("temperature" in c.buildBody([{ role: "user", content: "x" }], [], OPTS), false);
});

test("openai compat: a 429 is an http error that is not retryable by the harness", async () => {
  const fetchImpl = (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch;
  const c = new OpenAICompatClient("m", { apiKey: "k", baseUrl: "https://x.test", fetchImpl });
  await assert.rejects(c.chat([{ role: "user", content: "x" }], [], OPTS), (e: unknown) => e instanceof ModelError && e.status === 429 && e.retryable === false);
});
