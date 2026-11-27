import { int, pick, rng, shuffle } from "./rng.ts";

// Thirty two tasks with one correct answer each, generated from a seed with the solver beside the
// generator, so the expected answers are computed and never typed in. Half are plain (classify,
// extract, add up) and half need several steps (a refund policy, a schedule, a seating puzzle).
// COPY-OK: every string in this file is a prompt read by a model, not screen text.

export type Kind = "classify" | "extract" | "total" | "refund" | "schedule" | "seating";

export interface Task {
  id: string;
  kind: Kind;
  hard: boolean;
  prompt: string;
  expected: string;
  // The shape a correct answer has. The escalation rule checks it.
  format: RegExp;
}

const NAMES = ["Rosa", "Miguel", "Anna", "Paolo", "Lia", "Jun", "Mara", "Ben"];
const ITEMS = ["lamp", "kettle", "backpack", "headset", "blender", "tent", "router", "keyboard"];

const CATS = ["billing", "shipping", "returns", "technical", "account", "feedback"] as const;
const SAMPLES: Record<(typeof CATS)[number], string[]> = {
  billing: [
    "I was charged twice for order {n} and want one charge reversed.",
    "The invoice for order {n} shows a total higher than the price I saw at checkout.",
    "Please send me a receipt for the card payment on order {n}.",
  ],
  shipping: [
    "My parcel for order {n} has not arrived and the tracking page has said in transit for a week.",
    "The courier left order {n} at the wrong address.",
    "Can you change the delivery address on order {n} before it ships?",
  ],
  returns: [
    "I want to send back the {item} from order {n} because it is the wrong colour.",
    "How do I start a return for the {item} in order {n}?",
    "The {item} from order {n} does not fit my room, can I exchange it?",
  ],
  technical: [
    "The checkout page freezes every time I press pay, I tried two browsers.",
    "The app crashes when I open my order list.",
    "The discount code field does nothing when I tap apply.",
  ],
  account: [
    "I cannot log in and the password reset email never comes.",
    "Please delete my account and all my saved addresses.",
    "I need to change the email address on my profile.",
  ],
  feedback: [
    "The packaging was lovely and the {item} works perfectly, thank you.",
    "Your support team was quick and kind, I just wanted to say so.",
    "Great prices and fast delivery, I will order again.",
  ],
};
const NOISE = [
  "I am writing from my phone so sorry for the typing.",
  "I have been a customer for two years.",
  "My cousin recommended your shop.",
  "It is the end of a very long week.",
];

function classify(r: () => number, i: number): Task {
  const cat = CATS[i % CATS.length]!;
  const text = pick(r, SAMPLES[cat]).replace("{n}", String(int(r, 10000, 99999))).replace("{item}", pick(r, ITEMS));
  const question = `Which one category fits this message best: ${CATS.join(", ")}? Reply with the category word only.`;
  return {
    id: `classify-${i + 1}`,
    kind: "classify",
    hard: false,
    prompt: `${pick(r, NOISE)} ${text}\n\n${question}`,
    expected: cat,
    format: new RegExp(`^(${CATS.join("|")})$`, "i"),
  };
}

function extract(r: () => number, i: number): Task {
  const order = int(r, 10000, 99999);
  const phone = `09${int(r, 10000000, 99999999)}`;
  const ticket = `TK-${int(r, 1000, 9999)}`;
  const body = `Hi, this is ${pick(r, NAMES)}. You can reach me on ${phone}. My old ticket was ${ticket}. About my order, the number is ${order} and it still has not shipped.`;
  return {
    id: `extract-${i + 1}`,
    kind: "extract",
    hard: false,
    prompt: `${body}\n\nWhat is the order number? Reply with the five digit number only.`,
    expected: String(order),
    format: /^\d{5}$/,
  };
}

const money = (cents: number): string => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

function total(r: () => number, i: number): Task {
  const lines = [0, 1, 2].map(() => ({ item: pick(r, ITEMS), qty: int(r, 1, 4), cents: int(r, 300, 9900) }));
  const ship = int(r, 200, 900);
  const sum = lines.reduce((a, l) => a + l.qty * l.cents, 0) + ship;
  const rows = lines.map((l) => `${l.qty} x ${l.item} at ${money(l.cents)} dollars each`).join("; ");
  const intro = `An order has these lines: ${rows}. Shipping is a flat ${money(ship)} dollars.`;
  return {
    id: `total-${i + 1}`,
    kind: "total",
    hard: false,
    prompt: `${intro}\n\nWhat is the order total in dollars? Reply with the amount to two decimals only, for example 12.50.`,
    expected: money(sum),
    format: /^\$?\d+\.\d\d$/,
  };
}

function refund(r: () => number, i: number): Task {
  const qty = int(r, 1, 3);
  const unit = int(r, 1500, 19900);
  const coupon = pick(r, [0, 10, 20, 25]);
  const opened = r() < 0.6;
  const defective = r() < 0.4;
  const ship = int(r, 300, 1200);
  // All amounts in whole cents. The coupon cut and the fee are each rounded half up, in that order.
  const afterCoupon = Math.round((qty * unit * (100 - coupon)) / 100);
  const fee = opened && !defective ? Math.round((afterCoupon * 15) / 100) : 0;
  const cents = afterCoupon - fee + (defective ? ship : 0);
  const policy =
    "Refund policy. The refund for an item is its price times the quantity, reduced by the coupon percentage that was applied to the order. " +
    "If the item was opened and is not defective, a restocking fee of 15 percent of the amount after the coupon is deducted. " +
    "If the item is defective, no fee applies and the shipping cost is refunded as well. In every other case shipping is not refunded. " +
    "Round the coupon cut and the fee to the nearest cent, in that order.";
  const state = [opened ? "opened" : "unopened", defective ? "defective" : "not defective"].join(", ");
  const caseText = `Case: ${qty} x ${pick(r, ITEMS)} at ${money(unit)} dollars each, coupon ${coupon} percent, ${state}, shipping paid ${money(ship)} dollars.`;
  return {
    id: `refund-${i + 1}`,
    kind: "refund",
    hard: true,
    prompt: `${policy}\n\n${caseText}\n\nHow much is refunded, in dollars? Reply with the amount to two decimals only.`,
    expected: money(cents),
    format: /^\$?\d+\.\d\d$/,
  };
}

function hhmm(minutes: number): string {
  const m = 9 * 60 + minutes;
  return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function schedule(r: () => number, i: number): Task {
  const names = ["A", "B", "C", "D", "E", "F"];
  const dur = names.map(() => int(r, 2, 9) * 10);
  const deps = names.map((_, k) => {
    const d: number[] = [];
    for (let j = 0; j < k; j++) if (r() < 0.4) d.push(j);
    return d;
  });
  const finish: number[] = [];
  names.forEach((_, k) => {
    const start = Math.max(0, ...deps[k]!.map((j) => finish[j]!));
    finish[k] = start + dur[k]!;
  });
  const end = Math.max(...finish);
  const lines = names.map((n, k) => {
    const d = deps[k]!;
    const rule = d.length === 0 ? "has no prerequisite" : `can only start after ${d.map((j) => names[j]).join(" and ")} finish${d.length === 1 ? "es" : ""}`;
    return `Task ${n} takes ${dur[k]} minutes and ${rule}.`;
  });
  const intro = "A team has unlimited people, so every task starts the moment its prerequisites are done. Work starts at 09:00.";
  return {
    id: `schedule-${i + 1}`,
    kind: "schedule",
    hard: true,
    prompt: `${intro}\n${lines.join("\n")}\n\nAt what clock time is the last task done? Reply as HH:MM on a 24 hour clock only.`,
    expected: hhmm(end),
    format: /^\d\d:\d\d$/,
  };
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}

function seating(r: () => number, i: number): Task {
  const people = shuffle(r, NAMES).slice(0, 4);
  const all = permutations([0, 1, 2, 3]); // all[k][seat] = person index
  const truth = pick(r, all);
  const seatOf = (arr: number[], p: number): number => arr.indexOf(p);
  interface Clue {
    text: string;
    ok: (arr: number[]) => boolean;
  }
  const clues: Clue[] = [];
  for (let a = 0; a < 4; a++) {
    for (let s = 0; s < 4; s++) {
      clues.push({ text: `${people[a]} is not in seat ${s + 1}.`, ok: (arr) => seatOf(arr, a) !== s });
      clues.push({ text: `${people[a]} is in seat ${s + 1}.`, ok: (arr) => seatOf(arr, a) === s });
    }
    for (let b = 0; b < 4; b++) {
      if (a === b) continue;
      clues.push({ text: `${people[a]} sits somewhere to the left of ${people[b]}.`, ok: (arr) => seatOf(arr, a) < seatOf(arr, b) });
      if (a < b) clues.push({ text: `${people[a]} and ${people[b]} sit in neighbouring seats.`, ok: (arr) => Math.abs(seatOf(arr, a) - seatOf(arr, b)) === 1 });
    }
  }
  const valid = shuffle(r, clues.filter((c) => c.ok(truth)));
  const chosen: Clue[] = [];
  let remaining = all;
  // Add true clues, each of which rules out some arrangement, until exactly one is left.
  for (const c of valid) {
    if (remaining.length === 1) break;
    const next = remaining.filter((arr) => c.ok(arr));
    if (next.length < remaining.length) {
      chosen.push(c);
      remaining = next;
    }
  }
  const asked = int(r, 0, 3);
  const answer = people[truth[asked]!]!;
  const clueText = chosen.map((c) => `- ${c.text}`).join("\n");
  const intro = `Four people sit in a row in seats 1 to 4, seat 1 on the far left. ${people.join(", ")} each have one seat. These clues are all true:`;
  return {
    id: `seating-${i + 1}`,
    kind: "seating",
    hard: true,
    prompt: `${intro}\n${clueText}\n\nWho sits in seat ${asked + 1}? Reply with the first name only.`,
    expected: answer,
    format: new RegExp(`^(${people.join("|")})$`, "i"),
  };
}

export function buildTasks(seed = 5): Task[] {
  const r = rng(seed);
  const out: Task[] = [];
  for (let i = 0; i < 8; i++) out.push(classify(r, i));
  for (let i = 0; i < 4; i++) out.push(extract(r, i));
  for (let i = 0; i < 4; i++) out.push(total(r, i));
  for (let i = 0; i < 8; i++) out.push(refund(r, i));
  for (let i = 0; i < 4; i++) out.push(schedule(r, i));
  for (let i = 0; i < 4; i++) out.push(seating(r, i));
  return out;
}
