import type { Message } from "../../src/model.ts";
import { int, pick, rng } from "./rng.ts";

// A support desk log: one agent works through a long list of tickets. Every ticket states four facts,
// and a question later asks for one of them by ticket id. Where the ticket sits in the log (early,
// middle, late) is recorded, because trimming and summarising lose old facts first.

const FIRST = ["Rosa", "Miguel", "Anna", "Paolo", "Lia", "Jun", "Mara", "Ben", "Tess", "Carlo", "Nina", "Ramon", "Bea", "Luis", "Dana", "Ivan"];
const LAST = ["Santos", "Reyes", "Cruz", "Bautista", "Garcia", "Lim", "Tan", "Flores", "Mendoza", "Aquino", "Navarro", "Ramos"];
const ITEMS = ["lamp", "kettle", "backpack", "headset", "blender", "tent", "router", "keyboard", "fan", "toaster", "monitor", "stroller"];
const FIELDS = [
  { key: "order", ask: "order number", get: (t: Ticket) => t.order },
  { key: "refund", ask: "refund amount in dollars", get: (t: Ticket) => t.refund },
  { key: "ship", ask: "promised delivery in days", get: (t: Ticket) => t.days },
] as const;

interface Ticket {
  id: string;
  name: string;
  item: string;
  order: string;
  refund: string;
  days: string;
}

export interface HistoryQuestion {
  id: string;
  text: string;
  expected: string;
  position: "early" | "middle" | "late";
  ticket: number;
}

export interface History {
  messages: Message[];
  questions: HistoryQuestion[];
}

export const HISTORY_SYSTEM = "You are a support desk agent. Answer questions about tickets you handled earlier in this conversation. Reply with the value only.";

export function buildHistory(seed: number, tickets = 30, perPosition = 4): History {
  const r = rng(seed);
  const list: Ticket[] = [];
  for (let i = 0; i < tickets; i++) {
    list.push({
      id: `T-${String(i + 1).padStart(2, "0")}`,
      name: `${pick(r, FIRST)} ${pick(r, LAST)}`,
      item: pick(r, ITEMS),
      order: String(int(r, 10000, 99999)),
      refund: `${int(r, 12, 480)}.${String(int(r, 0, 99)).padStart(2, "0")}`,
      days: String(int(r, 2, 21)),
    });
  }
  const messages: Message[] = [{ role: "system", content: HISTORY_SYSTEM }];
  for (const t of list) {
    messages.push({
      role: "user",
      // COPY-OK: conversation text read by the model, not screen text.
      content: `Ticket ${t.id}. Customer ${t.name} wrote that the ${t.item} from order ${t.order} arrived damaged and asked what happens next. Please log it and reply to the customer.`,
    });
    messages.push({
      role: "assistant",
      // COPY-OK: conversation text read by the model, not screen text.
      content: `Logged ${t.id} for ${t.name}. I approved a refund of ${t.refund} dollars for the ${t.item} on order ${t.order}. A replacement will be delivered in ${t.days} days. I have emailed the customer.`,
    });
  }
  const third = Math.floor(tickets / 3);
  const bands = [
    { position: "early" as const, lo: 0, hi: third - 1 },
    { position: "middle" as const, lo: third, hi: 2 * third - 1 },
    { position: "late" as const, lo: 2 * third, hi: tickets - 1 },
  ];
  const questions: HistoryQuestion[] = [];
  let n = 0;
  for (const b of bands) {
    const used = new Set<number>();
    while (used.size < perPosition) used.add(int(r, b.lo, b.hi));
    for (const idx of used) {
      const t = list[idx]!;
      const f = pick(r, FIELDS);
      questions.push({
        id: `s${seed}q${String(++n).padStart(2, "0")}`,
        text: `For ticket ${t.id}, what was the ${f.ask}?`,
        expected: f.get(t),
        position: b.position,
        ticket: idx + 1,
      });
    }
  }
  return { messages, questions };
}
