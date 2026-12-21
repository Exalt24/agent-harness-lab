// LIFESPAN: permanent
// Watches a register of state licences and license applications and says what needs doing today:
//   node compliance/licences.ts [--today 2026-12-19]
// The renewal calendar is the NMLS one (checked 22 December 2026): the annual renewal period runs
// from 1 November to 31 December, and a late request can go in from 1 January to the end of February
// only where the state agency takes reinstatements. Which states do is data on each entry, because
// it differs by agency and has to be read off that agency's renewal checklist.
// https://mortgage.nationwidelicensingsystem.org/knowledge/Products/nmls/pubs/ugCompState/licensing/company/topics/licComp_renew_nmlsAnnualRenewalOverviewForCompanies.html
// The register in this file is invented sample data.

export interface Licence {
  state: string;
  type: string;
  /** The licence is good until 31 December of this year unless renewed. */
  paidThrough: number;
  /** Date the renewal (or late reinstatement) request was submitted, if it has been. */
  filed?: string;
  takesReinstatement: boolean;
}

export interface Application {
  state: string;
  type: string;
  submitted: string;
  /** Items the agency is still waiting on from us. */
  outstanding: string[];
  /** Last date either side did anything on it. */
  lastActivity: string;
}

export type LicenceStatus = "lapsed" | "late-can-reinstate" | "due" | "filed" | "current";

export interface Finding {
  state: string;
  type: string;
  status: LicenceStatus | "waiting-on-us" | "chase-agency" | "in-review";
  /** Days left to the deadline that matters now; null when there is none. */
  daysLeft: number | null;
  action: string;
}

/** An application with nothing owed by us and no movement for longer than this gets a follow-up. */
export const CHASE_AFTER_DAYS = 30;

const DAY_MS = 86_400_000;
const ms = (d: string): number => {
  const t = Date.parse(d + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) {
    throw new Error(`not a date: ${d}`);
  }
  return t;
};
export const daysBetween = (from: string, to: string): number => Math.round((ms(to) - ms(from)) / DAY_MS);

/** Last day of February, leap years included. */
const reinstatementEnd = (year: number): string => new Date(Date.UTC(year, 2, 0)).toISOString().slice(0, 10);

export function licenceStatus(l: Licence, today: string): Finding {
  ms(today);
  const out = (status: LicenceStatus, daysLeft: number | null, action: string): Finding => ({ state: l.state, type: l.type, status, daysLeft, action });
  const opens = `${l.paidThrough}-11-01`;
  const closes = `${l.paidThrough}-12-31`;
  const lateEnd = reinstatementEnd(l.paidThrough + 1);
  if (today < opens) return out("current", daysBetween(today, opens), "nothing to do until renewal opens");
  if (l.filed !== undefined && l.filed <= today && l.filed >= opens && (l.filed <= closes || (l.takesReinstatement && l.filed <= lateEnd))) {
    return out("filed", null, "submitted, watch for the agency's decision");
  }
  if (today <= closes) return out("due", daysBetween(today, closes), "submit the renewal before 31 December");
  if (l.takesReinstatement && today <= lateEnd) {
    return out("late-can-reinstate", daysBetween(today, lateEnd), "deadline missed: file a reinstatement and ask Legal whether activity must stop");
  }
  return out("lapsed", null, "licence ended: a new application is needed, and tell Legal today");
}

export function applicationStatus(a: Application, today: string): Finding {
  const quiet = daysBetween(a.lastActivity, today);
  const open = daysBetween(a.submitted, today);
  const base = { state: a.state, type: a.type, daysLeft: null };
  if (a.outstanding.length > 0) return { ...base, status: "waiting-on-us", action: `send: ${a.outstanding.join(", ")}` };
  if (quiet > CHASE_AFTER_DAYS) return { ...base, status: "chase-agency", action: `no movement for ${quiet} days, follow up with the agency` };
  return { ...base, status: "in-review", action: `open ${open} days, nothing owed by us` };
}

const ORDER: Finding["status"][] = ["lapsed", "late-can-reinstate", "due", "waiting-on-us", "chase-agency", "filed", "in-review", "current"];

/** Everything on the register, most urgent first. */
export function watch(licences: Licence[], applications: Application[], today: string): Finding[] {
  const all = [...licences.map((l) => licenceStatus(l, today)), ...applications.map((a) => applicationStatus(a, today))];
  return all.sort(
    (a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.daysLeft ?? 0) - (b.daysLeft ?? 0) || a.state.localeCompare(b.state) || a.type.localeCompare(b.type),
  );
}

export const SAMPLE_LICENCES: Licence[] = [
  { state: "Alpha", type: "consumer lender", paidThrough: 2026, takesReinstatement: true },
  { state: "Bravo", type: "consumer lender", paidThrough: 2026, filed: "2026-11-09", takesReinstatement: true },
  { state: "Charlie", type: "loan broker", paidThrough: 2026, takesReinstatement: false },
  { state: "Delta", type: "consumer lender", paidThrough: 2027, takesReinstatement: true },
  { state: "Echo", type: "collection agency", paidThrough: 2025, takesReinstatement: true },
];

export const SAMPLE_APPLICATIONS: Application[] = [
  { state: "Foxtrot", type: "consumer lender", submitted: "2026-09-14", outstanding: ["surety bond rider"], lastActivity: "2026-12-02" },
  { state: "Golf", type: "loan broker", submitted: "2026-08-03", outstanding: [], lastActivity: "2026-10-20" },
  { state: "Hotel", type: "consumer lender", submitted: "2026-11-23", outstanding: [], lastActivity: "2026-12-10" },
];

if (import.meta.filename === process.argv[1]) {
  const i = process.argv.indexOf("--today");
  const today = i >= 0 ? (process.argv[i + 1] ?? "") : new Date().toISOString().slice(0, 10);
  console.log(`Licence watch on ${today} (sample register)\n`);
  for (const f of watch(SAMPLE_LICENCES, SAMPLE_APPLICATIONS, today)) {
    const left = f.daysLeft === null ? "" : ` (${f.daysLeft} days left)`;
    console.log(`${f.status.padEnd(19)} ${(f.state + ", " + f.type).padEnd(30)} ${f.action}${f.status === "current" ? "" : left}`);
  }
}
