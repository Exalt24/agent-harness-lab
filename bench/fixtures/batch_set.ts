import { buildHandbook } from "./handbook.ts";
import type { HandbookQuestion } from "./handbook.ts";

// The fixed task set for the batching benchmark: the first 12 questions of the operations handbook
// (seed 11) over its first 16 product lines. 16 lines is about 3,500 tokens, small enough that 12
// separate requests fit in the free Groq limits (8,000 tokens a minute, 200,000 a day).
export const BATCH_SEED = 11;
export const BATCH_LINES = 16;
export const BATCH_QUESTIONS = 12;

export interface BatchSet {
  handbook: string;
  questions: HandbookQuestion[];
}

export function buildBatchSet(): BatchSet {
  const book = buildHandbook(BATCH_SEED, 30, BATCH_LINES);
  return { handbook: book.text, questions: book.questions.slice(0, BATCH_QUESTIONS) };
}
