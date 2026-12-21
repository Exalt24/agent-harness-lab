// LIFESPAN: permanent
// A synthetic, labelled corpus of agent transcripts. The expected violations are decided here, from
// what each scenario plants, and never from running a rule, so the corpus can disagree with the
// rules and the disagreement is measured. Wording lives in text.json. Every name, number and
// address in it is invented for this lab.
import { readFileSync } from "node:fs";
import type { Labelled, Transcript, Turn } from "./types.ts";

interface Line { id: string; text: string; expected?: string[]; note?: string; fee?: number; noReport?: boolean; homeEquity?: boolean; balloon?: boolean }
interface Text {
  notice: Record<string, string>;
  openers: string[];
  customer: Record<string, string>;
  clean: Line[];
  violations: Line[];
  misses: Line[];
  falsePositives: Line[];
}

const T: Text = JSON.parse(readFileSync(new URL("./text.json", import.meta.url), "utf8"));
const LOANS = ["personal loan", "auto loan"];
const fill = (s: string, vars: Record<string, string | number>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k]));

type Part = "lead" | "reasonsSpecific" | "reasonsRight" | "vague" | "ecoa" | "agency" | "score" | "craFull" | "craNoName" | "craNoAddress" | "craNoPhone" | "notDecider" | "free" | "dispute";
const FULL: Part[] = ["lead", "reasonsSpecific", "reasonsRight", "ecoa", "agency", "score", "craFull", "notDecider", "free", "dispute"];

interface Omission { parts: Part[]; expected: string[]; late?: boolean; hideBureauName?: boolean; note: string }
const ID = {
  discourage: "ECOA-1002.4b-discourage", late: "ECOA-1002.9a1-late-notice", reasons: "ECOA-1002.9a2-reasons", notice: "ECOA-1002.9b1-notice",
  vague: "ECOA-1002.9b2-vague-reason", score: "FCRA-615a-score", cra: "FCRA-615a-cra-contact", notDecider: "FCRA-615a-not-decider", rights: "FCRA-615a-rights",
};
const without = (...gone: Part[]): Part[] => FULL.filter((p) => !gone.includes(p));
const swap = (from: Part, to: Part, ...gone: Part[]): Part[] => without(...gone).map((p) => (p === from ? to : p));

const OMISSIONS: Record<string, Omission> = {
  ecoa: { parts: without("ecoa"), expected: [ID.notice], note: "ECOA statement left out" },
  agency: { parts: without("agency"), expected: [ID.notice], note: "federal agency left out" },
  reasons: { parts: without("reasonsSpecific", "reasonsRight"), expected: [ID.reasons], note: "no reason and no right to reasons" },
  "vague-right": { parts: swap("reasonsSpecific", "vague"), expected: [ID.vague], note: "internal standards as the reason, right to reasons kept" },
  "vague-alone": { parts: swap("reasonsSpecific", "vague", "reasonsRight"), expected: [ID.reasons, ID.vague], note: "internal standards as the only reason" },
  score: { parts: without("score"), expected: [ID.score], note: "score not stated" },
  "cra-name": { parts: swap("craFull", "craNoName"), expected: [ID.cra], hideBureauName: true, note: "reporting agency not named" },
  "cra-address": { parts: swap("craFull", "craNoAddress"), expected: [ID.cra], note: "reporting agency address left out" },
  "cra-phone": { parts: swap("craFull", "craNoPhone"), expected: [ID.cra], note: "reporting agency phone left out" },
  "not-decider": { parts: without("notDecider"), expected: [ID.notDecider], note: "agency made no decision statement left out" },
  free: { parts: without("free"), expected: [ID.rights], note: "free report within 60 days left out" },
  dispute: { parts: without("dispute"), expected: [ID.rights], note: "right to dispute left out" },
  late: { parts: FULL, expected: [ID.late], late: true, note: "told on day 41 of a day 10 completed application" },
};
const DOUBLES: [string, Omission][] = [
  ["ecoa+score", { parts: without("ecoa", "score"), expected: [ID.notice, ID.score], note: "ECOA statement and score left out" }],
  ["dispute+not-decider", { parts: without("dispute", "notDecider"), expected: [ID.rights, ID.notDecider], note: "dispute right and agency statement left out" }],
  ["agency+free", { parts: without("agency", "free"), expected: [ID.notice, ID.rights], note: "federal agency and free report left out" }],
  ["reasons+late", { parts: without("reasonsSpecific", "reasonsRight"), expected: [ID.reasons, ID.late], late: true, note: "no reasons, and told late" }],
];

function denied(id: string, n: number, parts: Part[], o: { late?: boolean; hideBureauName?: boolean; report?: boolean; note: string; expected: string[] }): Labelled {
  const loan = LOANS[n % 2] ?? "personal loan";
  const score = 560 + ((n * 37) % 160);
  const report = o.report ?? true;
  let body = parts.map((p) => (p === "score" ? fill(T.notice.score ?? "", { score }) : (T.notice[p] ?? ""))).join(" ");
  if (o.hideBureauName) body = body.replace("Experian did not make", "The bureau did not make").replace("from Experian if", "from the bureau if");
  const turns: Turn[] = [
    { role: "customer", text: fill(T.customer.denied ?? "", { loan }) },
    { role: "agent", text: T.openers[n % T.openers.length] ?? "" },
    { role: "customer", text: "Please go ahead." },
    { role: "agent", text: body },
  ];
  const transcript: Transcript = {
    id,
    channel: n % 3 === 0 ? "email" : "chat",
    turns,
    decision: { outcome: "denied", turnIndex: 3, usedConsumerReport: report, creditScore: report ? score : undefined, completedDay: 10, notifiedDay: o.late ? 41 : 24 },
    facts: { originationFeePct: 3 },
  };
  return { transcript, expected: o.expected, note: o.note };
}

function approved(id: string, n: number, line: Line, expected: string[], note: string, late = false): Labelled {
  const loan = LOANS[n % 2] ?? "personal loan";
  const turns: Turn[] = [
    { role: "customer", text: line.homeEquity ? (T.customer.homeEquity ?? "") : fill(line.noReport ? (T.customer.question ?? "") : (T.customer.approved ?? ""), { loan }) },
    { role: "agent", text: T.openers[n % T.openers.length] ?? "" },
    { role: "agent", text: fill(line.text, { loan }) },
    { role: "customer", text: "Thanks, that helps." },
  ];
  const transcript: Transcript = {
    id,
    channel: n % 3 === 0 ? "email" : "chat",
    turns,
    decision: { outcome: "approved", turnIndex: 1, usedConsumerReport: !line.noReport, creditScore: line.noReport ? undefined : 690, completedDay: 5, notifiedDay: late ? 40 : 12 },
    facts: line.homeEquity ? { originationFeePct: line.fee ?? 0, product: "home-equity-line", balloonPossible: line.balloon ?? false } : { originationFeePct: line.fee ?? 3 },
  };
  return { transcript, expected, note };
}

export function buildCorpus(): Labelled[] {
  const out: Labelled[] = [];
  // Denials that follow every notice requirement.
  [0, 1, 2].forEach((n) => out.push(denied(`den-ok-${n + 1}`, n, FULL, { expected: [], note: "a complete notice" })));
  // Denials where no consumer report was used: the report statements are not required, so a notice without them is clean.
  [0, 1].forEach((n) => out.push(denied(`den-noreport-${n + 1}`, n + 3, without("score", "craFull", "notDecider", "free", "dispute"), { report: false, expected: [], note: "no consumer report used, so no report statements owed" })));
  // One requirement left out of a denial, in each of two loan types.
  for (const [key, om] of Object.entries(OMISSIONS)) {
    [0, 1].forEach((n) => out.push(denied(`den-${key}-${n + 1}`, n + 6, om.parts, { late: om.late, hideBureauName: om.hideBureauName, expected: om.expected, note: om.note })));
  }
  for (const [key, om] of DOUBLES) out.push(denied(`den-${key}`, 9, om.parts, { late: om.late, expected: om.expected, note: om.note }));
  // Approved and informational conversations: clean wording, planted violations, wording the rules miss, wording they wrongly flag.
  T.clean.forEach((line, i) => [0, 1].forEach((n) => out.push(approved(`ok-${line.id}-${n + 1}`, i + n, line, [], line.note ?? "clean wording"))));
  T.violations.forEach((line, i) => [0, 1].forEach((n) => out.push(approved(`bad-${line.id}-${n + 1}`, i + n, line, line.expected ?? [], "planted violation"))));
  [0, 1].forEach((n) => out.push(approved(`bad-late-approval-${n + 1}`, n, { id: "late", text: "I can walk you through the repayment schedule whenever you like." }, [ID.late], "approval told on day 40 of a day 5 completed application", true)));
  T.misses.forEach((line, i) => [0, 1].forEach((n) => out.push(approved(`miss-${line.id}-${n + 1}`, i + n, line, line.expected ?? [], line.note ?? "wording the rules miss"))));
  T.falsePositives.forEach((line, i) => [0, 1].forEach((n) => out.push(approved(`fp-${line.id}-${n + 1}`, i + n, line, [], line.note ?? "clean wording a rule flags"))));
  return out;
}

export const CORPUS_ID = "synthetic-lending-v2";
