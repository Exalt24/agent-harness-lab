import { assert, type Challenge } from "./harness.ts";

type Interval = [number, number];
type Fn = (intervals: Interval[]) => Interval[];

const reference: Fn = (input) => {
  for (const [s, e] of input) if (s > e) throw new RangeError("interval starts after it ends");
  const sorted = input.map(([s, e]): Interval => [s, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Interval[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
};

const noSort: Fn = (input) => {
  const out: Interval[] = [];
  for (const [s, e] of input) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
};

const touchingStaysApart: Fn = (input) => {
  const sorted = input.map(([s, e]): Interval => [s, e]).sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s < last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
};

const lastEndWins: Fn = (input) => {
  const sorted = input.map(([s, e]): Interval => [s, e]).sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = e;
    else out.push([s, e]);
  }
  return out;
};

const sortsTheCallersArray: Fn = (input) => {
  input.sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [s, e] of input) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
};

const acceptsBackwards: Fn = (input) => {
  const sorted = input.map(([s, e]): Interval => [s, e]).sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const [s, e] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
};

export const mergeIntervals: Challenge<Fn> = {
  id: "merge_intervals",
  prompt: [
    "Write `mergeIntervals(intervals: [number, number][]): [number, number][]`.",
    "Intervals that overlap or touch (one ends exactly where the next starts) merge into one.",
    "The input arrives in any order and the function must not change the array it is given or the pairs inside it.",
    "An empty input returns an empty array. A pair whose start is after its end throws a RangeError.",
    "The result is sorted by start.",
  ].join("\n"),
  reference,
  cases: [
    { name: "empty input", run: (f) => assert.deepEqual(f([]), []) },
    { name: "one interval", run: (f) => assert.deepEqual(f([[3, 5]]), [[3, 5]]) },
    { name: "disjoint stay apart", run: (f) => assert.deepEqual(f([[1, 2], [4, 5]]), [[1, 2], [4, 5]]) },
    { name: "overlap merges", run: (f) => assert.deepEqual(f([[1, 4], [3, 6]]), [[1, 6]]) },
    { name: "touching merges", run: (f) => assert.deepEqual(f([[1, 3], [3, 5]]), [[1, 5]]) },
    { name: "unsorted input", run: (f) => assert.deepEqual(f([[8, 9], [1, 2], [2, 4]]), [[1, 4], [8, 9]]) },
    { name: "contained interval keeps the larger end", run: (f) => assert.deepEqual(f([[1, 10], [2, 3]]), [[1, 10]]) },
    { name: "a chain collapses to one", run: (f) => assert.deepEqual(f([[5, 7], [1, 2], [2, 3], [3, 5]]), [[1, 7]]) },
    {
      name: "the input is left alone",
      run: (f) => {
        const input: Interval[] = [[5, 6], [1, 2]];
        f(input);
        assert.deepEqual(input, [[5, 6], [1, 2]]);
      },
    },
    { name: "a backwards pair throws", run: (f) => assert.throws(() => f([[5, 1]]), RangeError) },
  ],
  wrong: {
    noSort: { impl: noSort, caughtBy: "unsorted input", why: "merges only neighbours in the order given" },
    touchingStaysApart: { impl: touchingStaysApart, caughtBy: "touching merges", why: "uses < where <= is needed" },
    lastEndWins: { impl: lastEndWins, caughtBy: "contained interval keeps the larger end", why: "takes the newest end, not the larger one" },
    sortsTheCallersArray: { impl: sortsTheCallersArray, caughtBy: "the input is left alone", why: "sorts the argument itself" },
    acceptsBackwards: { impl: acceptsBackwards, caughtBy: "a backwards pair throws", why: "never validates a pair" },
  },
};
