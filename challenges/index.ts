import type { Challenge } from "./harness.ts";
import { lruCache } from "./lru_cache.ts";
import { mergeIntervals } from "./merge_intervals.ts";
import { parseDuration } from "./parse_duration.ts";
import { slugify } from "./slugify.ts";

// Each challenge has its own function type, so the list holds them loosely and the harness stays generic.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const challenges: Challenge<any>[] = [mergeIntervals, parseDuration, lruCache, slugify];
