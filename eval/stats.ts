export interface Interval {
  low: number;
  high: number;
}

// Wilson score interval for a binomial proportion. It stays inside [0, 1] and behaves at 0 of n
// and n of n, which the plain normal interval does not. z = 1.96 gives 95 percent.
export function wilson(successes: number, n: number, z = 1.96): Interval | null {
  if (n <= 0) return null;
  if (successes < 0 || successes > n) throw new RangeError(`successes ${successes} outside 0..${n}`);
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { low: Math.max(0, center - half), high: Math.min(1, center + half) };
}

export const pct = (x: number): string => `${(x * 100).toFixed(0)}%`;

// A rate is never shown without its interval and its counts. No scored trials means no rate.
export function formatRate(pass: number, scored: number, errors: number): string {
  const ci = wilson(pass, scored);
  const err = errors > 0 ? `, ${errors} ERROR` : "";
  if (!ci) return `no scored trials${err}`;
  return `${pass}/${scored} = ${pct(pass / scored)} (95% CI ${pct(ci.low)} to ${pct(ci.high)})${err}`;
}

export function overlaps(a: Interval | null, b: Interval | null): boolean | null {
  if (!a || !b) return null;
  return a.low <= b.high && b.low <= a.high;
}

// Exact two sided McNemar test for matched pass/fail trials. onlyA is how many pairs A passed and
// B failed, onlyB the reverse. Pairs where both agree carry no information and are not counted.
// Under "no difference" each discordant pair is a fair coin, so the p value is twice the lower
// binomial tail, capped at 1. It works in log space so a few hundred pairs do not underflow.
export function mcnemarExact(onlyA: number, onlyB: number): number {
  if (!Number.isInteger(onlyA) || !Number.isInteger(onlyB) || onlyA < 0 || onlyB < 0) {
    throw new RangeError(`discordant counts must be whole numbers, got ${onlyA} and ${onlyB}`);
  }
  const n = onlyA + onlyB;
  if (n === 0) return 1;
  const k = Math.min(onlyA, onlyB);
  const logFact = [0];
  for (let i = 1; i <= n; i++) logFact.push((logFact[i - 1] ?? 0) + Math.log(i));
  let tail = 0;
  for (let i = 0; i <= k; i++) {
    tail += Math.exp((logFact[n] ?? 0) - (logFact[i] ?? 0) - (logFact[n - i] ?? 0) - n * Math.LN2);
  }
  return Math.min(1, 2 * tail);
}

// Holm step down adjustment for several comparisons at once. Looking at six pairs and reporting
// the smallest raw p value is the multiple comparison trap: about one in four runs of six
// no-difference pairs shows a raw p under 0.05 somewhere. Holm multiplies the smallest p by the
// number of tests, the next by one fewer, keeps the sequence from dropping, and caps at 1.
export function holm(pValues: number[]): number[] {
  const m = pValues.length;
  const order = pValues.map((p, i) => ({ p, i })).sort((x, y) => x.p - y.p);
  const adjusted = new Array<number>(m).fill(1);
  let running = 0;
  order.forEach(({ p, i }, rank) => {
    running = Math.max(running, Math.min(1, (m - rank) * p));
    adjusted[i] = running;
  });
  return adjusted;
}

// Cohen's kappa for two raters (or two runs, or a checker and a judge) over the same items: the
// agreement left after removing what two raters with these pass rates would match by chance.
// Null when chance agreement is already 1 (both always say the same thing), where kappa is undefined.
export function cohenKappa(a: boolean[], b: boolean[]): number | null {
  if (a.length !== b.length) throw new RangeError(`two ratings need the same items, got ${a.length} and ${b.length}`);
  const n = a.length;
  if (n === 0) return null;
  let agree = 0;
  let aYes = 0;
  let bYes = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) agree++;
    if (a[i]) aYes++;
    if (b[i]) bYes++;
  }
  const po = agree / n;
  const pe = (aYes / n) * (bYes / n) + (1 - aYes / n) * (1 - bYes / n);
  if (pe >= 1) return null;
  return (po - pe) / (1 - pe);
}
