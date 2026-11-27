import type { Message } from "../model.ts";

// Batching: N questions about the same large stable block go out as ONE request. The block is paid
// for once instead of N times, and the price is a new way to fail: one reply now carries every
// answer, so a cut or broken reply loses all of them and a wrong index puts an answer under the
// wrong question. Answers are matched to questions by the number the model wrote, never by position.

export interface BatchQuestion {
  id: string;
  text: string;
}

const FORMAT = // COPY-OK: an instruction read by the model, not screen text.
  'Answer every question in the numbered list. Reply with only a JSON array with one object per question, in the form {"n": <the number of the question>, "answer": "<the value only>"}, and nothing else.'; // COPY-OK: model instruction

// The stable block comes first in the system message, and the numbered questions are the only
// thing in the user message.
export function batchMessages(instructions: string, stableContext: string, questions: BatchQuestion[]): Message[] {
  if (questions.length === 0) throw new RangeError("a batch needs at least one question");
  return [
    { role: "system", content: `${instructions}\n${FORMAT}\n\n${stableContext}` },
    { role: "user", content: questions.map((q, i) => `${i + 1}. ${q.text}`).join("\n") },
  ];
}

export interface ParsedBatch {
  // "ok" means an array was read. Anything else means no answer in the reply could be used.
  status: "ok" | "not-json" | "not-array";
  // One slot per question, null where the reply had no usable answer for that number.
  answers: (string | null)[];
  // Numbers the reply used that are not in 1..count, so no question owns them.
  stray: number[];
  // Numbers the reply answered more than once. The question stays unanswered, because there is no way to tell which one the model meant.
  duplicates: number[];
}

// Models wrap the array in a code fence or add a sentence around it, so the reply is cut from the
// first [ to the last ].
function arrayText(reply: string): string {
  const start = reply.indexOf("[");
  const end = reply.lastIndexOf("]");
  return start >= 0 && end > start ? reply.slice(start, end + 1) : reply;
}

export function parseBatch(reply: string, count: number): ParsedBatch {
  const none = (status: ParsedBatch["status"]): ParsedBatch => ({ status, answers: Array.from({ length: count }, () => null), stray: [], duplicates: [] });
  let data: unknown;
  try {
    data = JSON.parse(arrayText(reply));
  } catch {
    return none("not-json");
  }
  if (!Array.isArray(data)) return none("not-array");
  const out = none("ok");
  const seen = new Set<number>();
  for (const item of data) {
    if (typeof item !== "object" || item === null) continue;
    const n = (item as Record<string, unknown>)["n"];
    const answer = (item as Record<string, unknown>)["answer"];
    if (typeof n !== "number" || !Number.isInteger(n)) continue;
    if (n < 1 || n > count) {
      out.stray.push(n);
      continue;
    }
    if (seen.has(n)) {
      if (!out.duplicates.includes(n)) out.duplicates.push(n);
      out.answers[n - 1] = null;
      continue;
    }
    seen.add(n);
    const slot = n - 1;
    out.answers[slot] = typeof answer === "string" || typeof answer === "number" ? String(answer) : null;
  }
  return out;
}
