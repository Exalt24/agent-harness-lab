import { ModelError } from "./model.ts";
import type { ChatOptions, ChatResult, Message, ModelClient, ToolSpec } from "./model.ts";

// A client for the chat completions format that Groq, OpenRouter and OpenAI itself all speak. The
// reason it exists here is the usage block: prompt_tokens, completion_tokens and, when a provider
// serves part of the prompt from its cache, prompt_tokens_details.cached_tokens. Reasoning tokens are
// already inside completion_tokens on these providers, which is how they are billed.

interface Choice {
  message?: { content?: string | null };
  finish_reason?: string | null;
}

interface CompletionResponse {
  choices?: Choice[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } | null };
}

export interface OpenAICompatOptions {
  apiKey: string;
  baseUrl: string;
  // Sent as reasoning_effort when set, for reasoning models that accept it.
  reasoningEffort?: "low" | "medium" | "high";
  maxCompletionTokens?: number;
  fetchImpl?: typeof fetch;
}

export class OpenAICompatClient implements ModelClient {
  readonly model: string;
  private readonly opts: OpenAICompatOptions;
  private readonly fetchImpl: typeof fetch;

  constructor(model: string, opts: OpenAICompatOptions) {
    this.model = model;
    this.opts = opts;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  buildBody(messages: Message[], tools: ToolSpec[], options: ChatOptions): Record<string, unknown> {
    // Tool calling needs the call id carried on each tool result, which this harness's messages do
    // not hold. Refusing is better than sending a request the provider would match wrongly.
    if (tools.length > 0 || messages.some((m) => m.role === "tool" || m.toolCalls?.length)) {
      throw new Error("OpenAICompatClient sends plain chat only; use GeminiClient or OllamaClient for tool calls");
    }
    const body: Record<string, unknown> = {
      model: this.model,
      messages: messages.map(toWire),
      max_completion_tokens: this.opts.maxCompletionTokens ?? 4096,
    };
    if (options.temperature !== undefined) body["temperature"] = options.temperature;
    if (this.opts.reasoningEffort) body["reasoning_effort"] = this.opts.reasoningEffort;
    return body;
  }

  async chat(messages: Message[], tools: ToolSpec[], options: ChatOptions): Promise<ChatResult> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.opts.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.opts.apiKey}` },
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
      throw new ModelError("http", `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    }
    let data: CompletionResponse;
    try {
      data = (await res.json()) as CompletionResponse;
    } catch {
      throw new ModelError("malformed", "response body was not JSON");
    }
    return parseCompletion(data);
  }
}

function toWire(m: Message): Record<string, unknown> {
  return { role: m.role, content: m.content };
}

export function parseCompletion(data: CompletionResponse): ChatResult {
  const choice = data.choices?.[0];
  const u = data.usage ?? {};
  const finish = choice?.finish_reason ?? "stop";
  return {
    message: choice?.message?.content ?? "",
    toolCalls: [],
    usage: {
      promptTokens: u.prompt_tokens ?? 0,
      completionTokens: u.completion_tokens ?? 0,
      cachedTokens: u.prompt_tokens_details?.cached_tokens ?? undefined,
    },
    finishReason: finish === "length" ? "length" : "stop",
  };
}
