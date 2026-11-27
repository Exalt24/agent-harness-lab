// LIFESPAN: permanent
import assert from "node:assert/strict";
import { test } from "node:test";
import { GeminiClient, parseResponse } from "../src/gemini.ts";
import { ModelError } from "../src/model.ts";
import type { Message } from "../src/model.ts";

const OPTS = { temperature: 0, numCtx: 0, timeoutMs: 1000 };

function fakeFetch(status: number, body: unknown, seen?: { url?: string; init?: RequestInit }): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    if (seen) {
      seen.url = String(url);
      if (init) seen.init = init;
    }
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof fetch;
}

test("response: cached tokens are read from cachedContentTokenCount", () => {
  const r = parseResponse({ candidates: [{ content: { parts: [{ text: "21" }] } }], usageMetadata: { promptTokenCount: 8357, cachedContentTokenCount: 6118, candidatesTokenCount: 2 } });
  assert.equal(r.usage.cachedTokens, 6118);
  assert.equal(r.usage.promptTokens, 8357);
});

test("response: no cache field means cachedTokens is absent, not 0", () => {
  const r = parseResponse({ candidates: [{ content: { parts: [{ text: "x" }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1 } });
  assert.equal(r.usage.cachedTokens, undefined);
});

test("response: hidden reasoning tokens are billed as output, so they join completionTokens", () => {
  const r = parseResponse({ candidates: [{ content: { parts: [{ text: "x" }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 13, thoughtsTokenCount: 43 } });
  assert.equal(r.usage.completionTokens, 56);
});

test("response: a part flagged as a thought is not part of the answer", () => {
  const r = parseResponse({ candidates: [{ content: { parts: [{ text: "let me think", thought: true }, { text: "42" }] } }] });
  assert.equal(r.message, "42");
});

test("response: MAX_TOKENS maps to length, a function call maps to tool_calls, anything else to stop", () => {
  assert.equal(parseResponse({ candidates: [{ content: { parts: [{ text: "" }] }, finishReason: "MAX_TOKENS" }] }).finishReason, "length");
  const call = parseResponse({ candidates: [{ content: { parts: [{ functionCall: { name: "lookup", args: { q: "a" } } }] } }] });
  assert.equal(call.finishReason, "tool_calls");
  assert.deepEqual(call.toolCalls, [{ id: "call_0", name: "lookup", arguments: { q: "a" } }]);
  assert.equal(parseResponse({ candidates: [{ content: { parts: [{ text: "x" }] }, finishReason: "STOP" }] }).finishReason, "stop");
});

test("request: system messages become systemInstruction, roles map to user and model, temperature 0 is sent", () => {
  const c = new GeminiClient("m", { apiKey: "k" });
  const messages: Message[] = [
    { role: "system", content: "rules" },
    { role: "user", content: "hi" },
    { role: "assistant", content: "", toolCalls: [{ id: "c", name: "lookup", arguments: { q: 1 } }] },
    { role: "tool", content: "found", toolName: "lookup" },
  ];
  const body = c.buildBody(messages, [{ name: "lookup", description: "d", parameters: { type: "object" } }], OPTS) as Record<string, any>;
  assert.deepEqual(body["systemInstruction"], { parts: [{ text: "rules" }] });
  assert.deepEqual(body["contents"].map((x: any) => x.role), ["user", "model", "user"]);
  assert.deepEqual(body["contents"][1].parts, [{ functionCall: { name: "lookup", args: { q: 1 } } }]);
  assert.deepEqual(body["contents"][2].parts, [{ functionResponse: { name: "lookup", response: { content: "found" } } }]);
  assert.equal(body["generationConfig"].temperature, 0);
  assert.equal(body["tools"][0].functionDeclarations[0].name, "lookup");
});

test("request: temperature unset sends no temperature at all", () => {
  const c = new GeminiClient("m", { apiKey: "k" });
  const body = c.buildBody([{ role: "user", content: "hi" }], [], { numCtx: 0, timeoutMs: 1000 }) as Record<string, any>;
  assert.equal("temperature" in body["generationConfig"], false);
});

test("request: the key goes in a header and never in the URL", async () => {
  const seen: { url?: string; init?: RequestInit } = {};
  const c = new GeminiClient("some-model", { apiKey: "SECRET-VALUE", fetchImpl: fakeFetch(200, { candidates: [{ content: { parts: [{ text: "ok" }] } }] }, seen) });
  await c.chat([{ role: "user", content: "hi" }], [], OPTS);
  assert.ok(!seen.url!.includes("SECRET-VALUE"));
  assert.match(seen.url!, /models\/some-model:generateContent$/);
  assert.equal((seen.init!.headers as Record<string, string>)["x-goog-api-key"], "SECRET-VALUE");
});

test("errors: 503 is retryable, 429 and 400 are not, and the body is shortened", async () => {
  const mk = (status: number) => new GeminiClient("m", { apiKey: "k", fetchImpl: fakeFetch(status, "x".repeat(900)) });
  for (const [status, retryable] of [[503, true], [500, true], [429, false], [400, false]] as const) {
    await assert.rejects(mk(status).chat([], [], OPTS), (e: unknown) => {
      assert.ok(e instanceof ModelError);
      assert.equal(e.retryable, retryable, `status ${status}`);
      assert.ok(e.message.length < 260);
      return true;
    });
  }
});

test("errors: a non JSON 200 body is a malformed error, a dropped connection is a transport error", async () => {
  await assert.rejects(new GeminiClient("m", { apiKey: "k", fetchImpl: fakeFetch(200, "<html>") }).chat([], [], OPTS), (e: unknown) => e instanceof ModelError && e.kind === "malformed");
  const boom = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  await assert.rejects(new GeminiClient("m", { apiKey: "k", fetchImpl: boom }).chat([], [], OPTS), (e: unknown) => e instanceof ModelError && e.kind === "transport");
});
