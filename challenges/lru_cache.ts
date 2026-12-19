import { assert, type Challenge } from "./harness.ts";

interface Cache {
  get(key: string): number | undefined;
  set(key: string, value: number): void;
  readonly size: number;
}
type Make = (capacity: number) => Cache;

function checkCapacity(capacity: number): void {
  if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError("capacity must be a whole number of at least 1");
}

const reference: Make = (capacity) => {
  checkCapacity(capacity);
  const map = new Map<string, number>();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key) as number;
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      if (map.size > capacity) map.delete(map.keys().next().value as string);
    },
    get size() {
      return map.size;
    },
  };
};

const getDoesNotRefresh: Make = (capacity) => {
  checkCapacity(capacity);
  const map = new Map<string, number>();
  return {
    get: (key) => map.get(key),
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      if (map.size > capacity) map.delete(map.keys().next().value as string);
    },
    get size() {
      return map.size;
    },
  };
};

const setDoesNotRefresh: Make = (capacity) => {
  checkCapacity(capacity);
  const map = new Map<string, number>();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key) as number;
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      if (map.has(key)) {
        map.set(key, value);
        return;
      }
      map.set(key, value);
      if (map.size > capacity) map.delete(map.keys().next().value as string);
    },
    get size() {
      return map.size;
    },
  };
};

const evictsNewest: Make = (capacity) => {
  checkCapacity(capacity);
  const map = new Map<string, number>();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key) as number;
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      if (map.size >= capacity) {
        const keys = [...map.keys()];
        map.delete(keys[keys.length - 1] as string);
      }
      map.set(key, value);
    },
    get size() {
      return map.size;
    },
  };
};

const evictsBeforeUpdating: Make = (capacity) => {
  checkCapacity(capacity);
  const map = new Map<string, number>();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key) as number;
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      if (map.size >= capacity) map.delete(map.keys().next().value as string);
      map.delete(key);
      map.set(key, value);
    },
    get size() {
      return map.size;
    },
  };
};

const noCapacityCheck: Make = (capacity) => {
  const map = new Map<string, number>();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key) as number;
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      if (map.size > capacity) map.delete(map.keys().next().value as string);
    },
    get size() {
      return map.size;
    },
  };
};

export const lruCache: Challenge<Make> = {
  id: "lru_cache",
  prompt: [
    "Write `makeCache(capacity: number)` that returns an object with `get(key)`, `set(key, value)` and a read only `size`.",
    "It keeps at most `capacity` entries.",
    "A new key over the limit drops the least recently used entry.",
    "A `get` of an existing key counts as a use, and so does `set`.",
    "A `get` of a missing key returns undefined and counts as nothing.",
    "Setting an existing key replaces its value, never grows the cache and never drops another entry.",
    "A capacity that is not a whole number of at least 1 throws a RangeError.",
  ].join("\n"),
  reference,
  cases: [
    {
      name: "keeps what fits",
      run: (make) => {
        const c = make(2);
        c.set("a", 1);
        c.set("b", 2);
        assert.equal(c.get("a"), 1);
        assert.equal(c.get("b"), 2);
        assert.equal(c.size, 2);
      },
    },
    {
      name: "drops the oldest when full",
      run: (make) => {
        const c = make(2);
        c.set("a", 1);
        c.set("b", 2);
        c.set("c", 3);
        assert.equal(c.get("a"), undefined);
        assert.equal(c.get("c"), 3);
        assert.equal(c.size, 2);
      },
    },
    {
      name: "a get counts as a use",
      run: (make) => {
        const c = make(2);
        c.set("a", 1);
        c.set("b", 2);
        c.get("a");
        c.set("c", 3);
        assert.equal(c.get("b"), undefined);
        assert.equal(c.get("a"), 1);
      },
    },
    {
      name: "a set of an existing key counts as a use",
      run: (make) => {
        const c = make(2);
        c.set("a", 1);
        c.set("b", 2);
        c.set("a", 10);
        c.set("c", 3);
        assert.equal(c.get("b"), undefined);
        assert.equal(c.get("a"), 10);
      },
    },
    {
      name: "updating a key at full size drops nothing",
      run: (make) => {
        const c = make(2);
        c.set("a", 1);
        c.set("b", 2);
        c.set("b", 20);
        assert.equal(c.size, 2);
        assert.equal(c.get("a"), 1);
        assert.equal(c.get("b"), 20);
      },
    },
    {
      name: "a missing key counts as nothing",
      run: (make) => {
        const c = make(2);
        c.set("a", 1);
        c.set("b", 2);
        assert.equal(c.get("zzz"), undefined);
        c.set("c", 3);
        assert.equal(c.get("a"), undefined);
      },
    },
    {
      name: "capacity one keeps only the newest",
      run: (make) => {
        const c = make(1);
        c.set("a", 1);
        c.set("b", 2);
        assert.equal(c.get("a"), undefined);
        assert.equal(c.get("b"), 2);
      },
    },
    {
      name: "a bad capacity throws",
      run: (make) => {
        assert.throws(() => make(0), RangeError);
        assert.throws(() => make(-1), RangeError);
        assert.throws(() => make(1.5), RangeError);
        assert.throws(() => make(Number.NaN), RangeError);
      },
    },
  ],
  wrong: {
    getDoesNotRefresh: { impl: getDoesNotRefresh, caughtBy: "a get counts as a use", why: "reads leave the order alone" },
    setDoesNotRefresh: { impl: setDoesNotRefresh, caughtBy: "a set of an existing key counts as a use", why: "an overwrite keeps the old position" },
    evictsNewest: { impl: evictsNewest, caughtBy: "drops the oldest when full", why: "removes the last key instead of the first" },
    evictsBeforeUpdating: { impl: evictsBeforeUpdating, caughtBy: "updating a key at full size drops nothing", why: "makes room before it checks for the key" },
    noCapacityCheck: { impl: noCapacityCheck, caughtBy: "a bad capacity throws", why: "accepts 0, negatives and fractions" },
  },
};
