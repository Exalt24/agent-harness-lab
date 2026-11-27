import type { Message } from "../model.ts";

// Provider prompt caches match on the START of the prompt: the longest run of identical leading
// tokens is what gets served from cache. So the order of a prompt decides what can be cached.
// Anything that changes per request (a request id, a clock, the user's name) belongs after the big
// stable block, never in front of it.

export interface PromptParts {
  instructions: string;
  // The large block that is the same on every request, such as a handbook or a tool guide.
  stableContext: string;
  // Fields that change per request.
  volatile: string;
  question: string;
}

// The common mistake: a per request header ahead of everything else. No two requests share a prefix
// longer than the first few characters of it.
export function layoutNaive(p: PromptParts): Message[] {
  return [
    { role: "system", content: `${p.volatile}\n\n${p.instructions}\n\n${p.stableContext}` },
    { role: "user", content: p.question },
  ];
}

// Same words, same question. The stable block comes first and the changing fields ride in the final
// user message, so every request shares the whole system prompt as its prefix.
export function layoutStablePrefix(p: PromptParts): Message[] {
  return [
    { role: "system", content: `${p.instructions}\n\n${p.stableContext}` },
    { role: "user", content: `${p.volatile}\n\n${p.question}` },
  ];
}

export function flatten(messages: Message[]): string {
  return messages.map((m) => `${m.role}\u0001${m.content}`).join("\u0002");
}

export function commonPrefixLength(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

// Offline check that needs no provider: for each consecutive pair of requests, the share of the
// first request's characters that the second one repeats from the start. 1 means a perfect prefix.
export function prefixStability(requests: Message[][]): number {
  if (requests.length < 2) throw new RangeError("prefix stability needs at least two requests");
  let sum = 0;
  for (let i = 1; i < requests.length; i++) {
    const a = flatten(requests[i - 1]!);
    const b = flatten(requests[i]!);
    sum += commonPrefixLength(a, b) / Math.max(1, Math.min(a.length, b.length));
  }
  return sum / (requests.length - 1);
}
