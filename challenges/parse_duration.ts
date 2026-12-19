import { assert, type Challenge } from "./harness.ts";

type Fn = (text: string) => number;

const reference: Fn = (text) => {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!m || text === "") throw new RangeError(`not a duration: ${JSON.stringify(text)}`);
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
};

const acceptsEmpty: Fn = (text) => {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!m) throw new RangeError("not a duration");
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
};

const anyOrder: Fn = (text) => {
  const re = /(\d+)([hms])/g;
  let total = 0;
  let used = 0;
  for (const m of text.matchAll(re)) {
    used += m[0].length;
    const n = Number(m[1]);
    total += m[2] === "h" ? n * 3600 : m[2] === "m" ? n * 60 : n;
  }
  if (used === 0 || used !== text.length) throw new RangeError("not a duration");
  return total;
};

const bareNumberIsSeconds: Fn = (text) => {
  if (/^\d+$/.test(text)) return Number(text);
  return reference(text);
};

const hourIsSixtyMinutes: Fn = (text) => {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!m || text === "") throw new RangeError("not a duration");
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
};

const trimsSpaces: Fn = (text) => reference(text.trim());

export const parseDuration: Challenge<Fn> = {
  id: "parse_duration",
  prompt: [
    "Write `parseDuration(text: string): number` that turns `1h30m15s` into seconds.",
    "The units are h, m and s, in that order.",
    "Each unit appears at most once and at least one is present.",
    "`90s` is 90 seconds, so a unit is not capped at 59. `0s` is 0.",
    "Anything else throws a RangeError.",
    "That covers an empty string, a bare number like `30`, `1m1h`, `1h1h`, any space and any other letter.",
  ].join("\n"),
  reference,
  cases: [
    { name: "hours minutes seconds", run: (f) => assert.equal(f("1h30m15s"), 5415) },
    { name: "one unit", run: (f) => assert.equal(f("2h"), 7200) },
    { name: "minutes alone", run: (f) => assert.equal(f("45m"), 2700) },
    { name: "a unit is not capped at 59", run: (f) => assert.equal(f("90s"), 90) },
    { name: "zero is allowed", run: (f) => assert.equal(f("0s"), 0) },
    { name: "an hour is 3600 seconds", run: (f) => assert.equal(f("1h"), 3600) },
    { name: "empty string throws", run: (f) => assert.throws(() => f(""), RangeError) },
    { name: "a bare number throws", run: (f) => assert.throws(() => f("30"), RangeError) },
    { name: "units out of order throw", run: (f) => assert.throws(() => f("1m1h"), RangeError) },
    { name: "a repeated unit throws", run: (f) => assert.throws(() => f("1h1h"), RangeError) },
    { name: "a space throws", run: (f) => assert.throws(() => f(" 5m"), RangeError) },
    { name: "another letter throws", run: (f) => assert.throws(() => f("5d"), RangeError) },
  ],
  wrong: {
    acceptsEmpty: { impl: acceptsEmpty, caughtBy: "empty string throws", why: "every group is optional, so nothing matches too" },
    anyOrder: { impl: anyOrder, caughtBy: "units out of order throw", why: "scans for pairs and ignores their order" },
    bareNumberIsSeconds: { impl: bareNumberIsSeconds, caughtBy: "a bare number throws", why: "a helpful default nobody asked for" },
    hourIsSixtyMinutes: { impl: hourIsSixtyMinutes, caughtBy: "an hour is 3600 seconds", why: "multiplies hours by 60, not 3600" },
    trimsSpaces: { impl: trimsSpaces, caughtBy: "a space throws", why: "tidies the input instead of refusing it" },
  },
};
