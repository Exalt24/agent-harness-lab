import { int, rng, shuffle } from "./rng.ts";

// A fixed operations handbook of about 8,000 tokens and a fixed list of questions about it. Every
// question has exactly one correct number, so the score is a plain string comparison.

const LINES = [
  "bulk lighting", "garden tools", "pet feeders", "desk lamps", "yoga mats", "phone cases", "water bottles", "camping stoves",
  "kitchen scales", "board games", "bike lights", "wall clocks", "tote bags", "candle sets", "hair dryers", "travel pillows",
  "drawing tablets", "ink cartridges", "tent pegs", "rain jackets", "flash drives", "lunch boxes", "picture frames", "shower heads",
  "door mats", "mouse pads", "key holders", "sun hats", "plant pots", "bath towels", "paint sets", "wine glasses", "step stools",
  "shoe racks", "cable ties", "night lights",
] as const;

const ATTRS = [
  { key: "return window", unit: "days", lo: 7, hi: 45 },
  { key: "restocking fee", unit: "percent", lo: 3, hi: 25 },
  { key: "warranty length", unit: "months", lo: 3, hi: 36 },
  { key: "handling time", unit: "hours", lo: 4, hi: 72 },
  { key: "minimum order", unit: "units", lo: 2, hi: 60 },
] as const;

export interface HandbookQuestion {
  id: string;
  text: string;
  expected: string;
}

export interface Handbook {
  text: string;
  questions: HandbookQuestion[];
}

export function buildHandbook(seed = 11, questionCount = 30, lineCount: number = LINES.length): Handbook {
  const r = rng(seed);
  const facts: { line: string; attr: (typeof ATTRS)[number]; value: number }[] = [];
  for (const line of LINES.slice(0, lineCount)) for (const attr of ATTRS) facts.push({ line, attr, value: int(r, attr.lo, attr.hi) });
  const order = shuffle(r, facts);
  const clauses = order.map((f, i) => {
    // COPY-OK: handbook text read by the model, not screen text.
    return `Clause ${i + 1}. For the ${f.line} product line, the ${f.attr.key} is ${f.value} ${f.attr.unit}. This applies to every order shipped from the Cebu warehouse and is reviewed each quarter by the operations lead.`;
  });
  const text = `OPERATIONS HANDBOOK\n\n${clauses.join("\n")}`;
  const chosen = shuffle(r, facts).slice(0, questionCount);
  const questions = chosen.map((f, i) => ({
    id: `q${String(i + 1).padStart(2, "0")}`,
    text: `What is the ${f.attr.key} in ${f.attr.unit} for the ${f.line} product line?`,
    expected: String(f.value),
  }));
  return { text, questions };
}

// COPY-OK: an instruction read by the model, not screen text.
export const HANDBOOK_INSTRUCTIONS = "You are the operations desk assistant. Answer only from the handbook below. Reply with the value only, not the clause number.";

// What changes on every request in a real deployment. The id and the clock are different each call.
export function volatileHeader(index: number, now: Date): string {
  return `Request ${index + 1} at ${now.toISOString()} for desk agent ${["Rosa", "Miguel", "Anna", "Paolo"][index % 4]}.`;
}
