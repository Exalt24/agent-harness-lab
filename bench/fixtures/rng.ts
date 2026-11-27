// A small seeded generator (mulberry32) so every fixture rebuilds byte for byte from its seed.
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const int = (r: () => number, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

export function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

export function shuffle<T>(r: () => number, xs: readonly T[]): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

// Score an answer against the one value a question has. Case and the characters around the value
// do not matter; a different value does.
export function normalize(s: string): string {
  return s.trim().replace(/[\s$,]/g, "").replace(/\.$/, "").toLowerCase();
}

// True when the answer names the expected value. Text must match after normalising. A number must be
// the one number in the answer, so "9 days" and "$1,234.50" count, while "9 or 10" or a ticket id
// next to the value does not.
export function sameValue(expected: string, answer: string): boolean {
  const a = normalize(expected);
  if (a === normalize(answer)) return true;
  if (!/^\d+(\.\d+)?$/.test(a)) return false;
  const numbers = answer.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
  return numbers.length === 1 && Number(numbers[0]) === Number(a);
}
