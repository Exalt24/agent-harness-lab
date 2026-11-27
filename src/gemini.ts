import { ModelError } from "./model.ts";
import type { ChatOptions, ChatResult, Message, ModelClient, ToolCall, ToolSpec } from "./model.ts";

// A client for the Gemini generateContent API. It exists so the cost ledger sees real usage numbers
// from a provider that reports its own cache hits (cachedContentTokenCount) and bills hidden
// reasoning tokens as output (thoughtsTokenCount). The wire format is mapped by hand and covered by
// tests that replay recorded response shapes, with no network.

interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: { name?: string; args?: Record<string, unknown> };
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  usageMetadata?: {
    promptTokenCount?: number;
    cachedContentTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

export interface GeminiOptions {
  apiKey: string;
  baseUrl?: string;
  // Hidden reasoning counts toward this limit on the newer models, so it has to leave room for it.
  maxOutputTokens?: number;
  fetchImpl?: typeof fetch;
}

export class GeminiClient implements ModelClient {
  readonly model: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly maxOutputTokens: number;
  private readonly fetchImpl: typeof fetch;

  constructor(model: string, opts: GeminiOptions) {
    this.model = model;
    this.apiKey = opts.apiKey;
    this.baseUrl = opts.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
    this.maxOutputTokens = opts.maxOutputTokens ?? 2048;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  // Exposed so a test can check the exact request without a network.
  buildBody(messages: Message[], tools: ToolSpec[], options: ChatOptions): Record<string, unknown> {
    const system = messages.filter((m) => m.role === "system").map((m) => m.content);
    const generationConfig: Record<string, unknown> = { maxOutputTokens: this.maxOutputTokens };
    if (options.temperature !== undefined) generationConfig["temperature"] = options.temperature;
    const body: Record<string, unknown> = {
      contents: messages.filter((m) => m.role !== "system").map(toContent),
      generationConfig,
    };
    if (system.length > 0) body["systemInstruction"] = { parts: [{ text: system.join("\n\n") }] };
    if (tools.length > 0) {
      body["tools"] = [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }];
    }
    return body;
  }

  async chat(messages: Message[], tools: ToolSpec[], options: ChatOptions): Promise<ChatResult> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/models/${this.model}:generateContent`, {
        method: "POST",
        // The key travels in a header, never in the URL, so it cannot end up in a log line.
        headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify(this.buildBody(messages, tools, options)),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
        throw new ModelError("timeout", `no answer within ${options.timeoutMs} ms`);
      }
      throw new ModelError("transport", err instanceof Error ? err.message : String(err));
    }
    if (!res.ok) {
      throw new ModelError("http", `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
    }
    let data: GeminiResponse;
    try {
      data = (await res.json()) as GeminiResponse;
    } catch {
      throw new ModelError("malformed", "response body was not JSON");
    }
    return parseResponse(data);
  }
}

function toContent(m: Message): Record<string, unknown> {
  if (m.role === "tool") {
    return { role: "user", parts: [{ functionResponse: { name: m.toolName ?? "tool", response: { content: m.content } } }] };
  }
  if (m.role === "assistant") {
    const parts: Record<string, unknown>[] = [];
    if (m.content !== "") parts.push({ text: m.content });
    for (const c of m.toolCalls ?? []) parts.push({ functionCall: { name: c.name, args: c.arguments } });
    return { role: "model", parts: parts.length > 0 ? parts : [{ text: "" }] };
  }
  return { role: "user", parts: [{ text: m.content }] };
}

export function parseResponse(data: GeminiResponse): ChatResult {
  const cand = data.candidates?.[0];
  const parts = cand?.content?.parts ?? [];
  // A part flagged as a thought is the model's reasoning summary, never part of the answer.
  const message = parts.filter((p) => p.text !== undefined && p.thought !== true).map((p) => p.text).join("");
  const toolCalls: ToolCall[] = parts.flatMap((p, i) =>
    p.functionCall?.name ? [{ id: `call_${i}`, name: p.functionCall.name, arguments: p.functionCall.args ?? {} }] : [],
  );
  const u = data.usageMetadata ?? {};
  const finish = cand?.finishReason ?? "STOP";
  return {
    message,
    toolCalls,
    // Reasoning tokens are billed as output, so they are part of completionTokens.
    usage: {
      promptTokens: u.promptTokenCount ?? 0,
      completionTokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      cachedTokens: u.cachedContentTokenCount,
    },
    finishReason: toolCalls.length > 0 ? "tool_calls" : finish === "MAX_TOKENS" ? "length" : "stop",
  };
}
