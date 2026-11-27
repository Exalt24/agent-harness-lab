import { fitMessages } from "../context.ts";
import type { ChatOptions, Message, ModelClient } from "../model.ts";

// Two ways to shrink a long conversation before it is sent again.

export const SUMMARY_PREFIX = "[summary of the earlier conversation]";

// Trimming: drop the oldest messages until the estimate fits. This reuses the harness's own
// fitMessages, which keeps the system prompt and the first user message and leaves a visible note.
export function trimHistory(messages: Message[], budgetTokens: number): { messages: Message[]; dropped: number } {
  return fitMessages(messages, budgetTokens);
}

const SUMMARY_SYSTEM =
  // COPY-OK: this text is an instruction read by the model, not shown in an app screen.
  "You compress a support desk log. Write a compact list with one line per ticket. Keep every ticket id, " +
  "order number, name, amount and date as written. Drop greetings and pleasantries. Output only the list.";

// Rolling summary: the older part of the conversation is replaced by one message written by a model,
// and the newest messages stay word for word. The summary call is a real call that costs tokens, so
// it takes a client that the ledger meters like any other.
export async function summarizeOlder(
  client: ModelClient,
  messages: Message[],
  keepLast: number,
  options: ChatOptions,
): Promise<{ messages: Message[]; summarized: number; summaryTokens: number }> {
  if (keepLast < 0 || !Number.isInteger(keepLast)) throw new RangeError("keepLast must be a whole number of messages");
  const body = messages.filter((m) => m.role !== "system");
  const system = messages.filter((m) => m.role === "system");
  // Keep the cut on a turn boundary: the kept part must start with a user message.
  let cut = Math.max(0, body.length - keepLast);
  while (cut < body.length && body[cut]!.role !== "user") cut++;
  const older = body.slice(0, cut);
  if (older.length === 0) return { messages, summarized: 0, summaryTokens: 0 };
  const transcript = older.map((m) => `${m.role === "user" ? "CUSTOMER" : "AGENT"}: ${m.content}`).join("\n");
  const res = await client.chat(
    [
      { role: "system", content: SUMMARY_SYSTEM },
      { role: "user", content: transcript },
    ],
    [],
    options,
  );
  const summary = res.message.trim();
  if (summary === "") throw new Error("the summary call returned nothing, so the history was left untouched");
  // The summary rides in a user message followed by a short assistant acknowledgement, so the roles
  // keep alternating for providers that require it.
  const head: Message[] = [
    { role: "user", content: `${SUMMARY_PREFIX}\n${summary}` },
    { role: "assistant", content: "Understood." },
  ];
  return { messages: [...system, ...head, ...body.slice(cut)], summarized: older.length, summaryTokens: res.usage.completionTokens };
}
