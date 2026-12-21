// LIFESPAN: permanent
import assert from "node:assert/strict";
import { test } from "node:test";
import { applicationStatus, CHASE_AFTER_DAYS, daysBetween, licenceStatus, SAMPLE_APPLICATIONS, SAMPLE_LICENCES, watch } from "../compliance/licences.ts";
import type { Application, Licence } from "../compliance/licences.ts";

const lic = (over: Partial<Licence> = {}): Licence => ({ state: "Alpha", type: "consumer lender", paidThrough: 2026, takesReinstatement: true, ...over });
const app = (over: Partial<Application> = {}): Application => ({ state: "Foxtrot", type: "consumer lender", submitted: "2026-09-01", outstanding: [], lastActivity: "2026-12-01", ...over });
const at = (today: string, over: Partial<Licence> = {}) => licenceStatus(lic(over), today);

test("the renewal period opens on 1 November and closes on 31 December", () => {
  assert.equal(at("2026-10-31").status, "current");
  assert.equal(at("2026-10-31").daysLeft, 1);
  assert.equal(at("2026-11-01").status, "due");
  assert.equal(at("2026-11-01").daysLeft, 60);
  assert.equal(at("2026-12-31").status, "due");
  assert.equal(at("2026-12-31").daysLeft, 0);
});

test("a missed deadline can be reinstated to the end of February only where the agency takes it", () => {
  assert.equal(at("2027-01-01").status, "late-can-reinstate");
  assert.equal(at("2027-02-28").status, "late-can-reinstate");
  assert.equal(at("2027-02-28").daysLeft, 0);
  assert.equal(at("2027-03-01").status, "lapsed");
  assert.equal(at("2027-01-01", { takesReinstatement: false }).status, "lapsed");
});

test("a leap year gives February its 29th day", () => {
  assert.equal(at("2028-02-29", { paidThrough: 2027 }).status, "late-can-reinstate");
  assert.equal(at("2028-02-29", { paidThrough: 2027 }).daysLeft, 0);
  assert.equal(at("2028-03-01", { paidThrough: 2027 }).status, "lapsed");
});

test("a filed request counts only when it went in inside a window that was open to it", () => {
  assert.equal(at("2026-12-20", { filed: "2026-11-01" }).status, "filed");
  assert.equal(at("2027-06-01", { filed: "2026-12-31" }).status, "filed");
  assert.equal(at("2027-01-10", { filed: "2027-01-05" }).status, "filed");
  assert.equal(at("2027-01-10", { filed: "2027-01-05", takesReinstatement: false }).status, "lapsed");
  assert.equal(at("2027-04-01", { filed: "2027-03-15" }).status, "lapsed");
  assert.equal(at("2026-12-20", { filed: "2025-11-15" }).status, "due", "last year's filing does not renew this year");
  assert.equal(at("2026-11-05", { filed: "2026-11-20" }).status, "due", "a date in the future is not filed yet");
});

test("an application owes us action before the agency is chased", () => {
  assert.equal(applicationStatus(app({ outstanding: ["bond"], lastActivity: "2026-01-01" }), "2026-12-19").status, "waiting-on-us");
  assert.equal(applicationStatus(app({ lastActivity: "2026-11-19" }), "2026-12-19").status, "in-review");
  assert.equal(daysBetween("2026-11-19", "2026-12-19"), CHASE_AFTER_DAYS);
  assert.equal(applicationStatus(app({ lastActivity: "2026-11-18" }), "2026-12-19").status, "chase-agency");
});

test("the list is ordered most urgent first and keeps every entry", () => {
  const list = watch(SAMPLE_LICENCES, SAMPLE_APPLICATIONS, "2026-12-19");
  assert.equal(list.length, SAMPLE_LICENCES.length + SAMPLE_APPLICATIONS.length);
  assert.deepEqual(
    list.map((f) => `${f.state}:${f.status}`),
    ["Echo:lapsed", "Alpha:due", "Charlie:due", "Foxtrot:waiting-on-us", "Golf:chase-agency", "Bravo:filed", "Hotel:in-review", "Delta:current"],
  );
});

test("a date that does not exist is refused instead of being rolled forward", () => {
  for (const bad of ["2026-02-30", "2026-13-01", "19 December", ""]) assert.throws(() => at(bad), /not a date/);
});
