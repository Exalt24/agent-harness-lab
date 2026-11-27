import { readFileSync } from "node:fs";
import type { Usage } from "../model.ts";

// One model's published list price, in US dollars per million tokens. cachedInputPerMTok is what the
// provider charges for the part of the prompt it served from its cache. When it is absent, cached
// tokens are billed at the full input price, which can only overstate the cost.
export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
  cachedInputPerMTok?: number;
  source: string;
  note?: string;
}

export interface PriceTable {
  currency: "USD";
  retrieved: string;
  models: Record<string, ModelPrice>;
}

export function loadPrices(path: string): PriceTable {
  const raw = JSON.parse(readFileSync(path, "utf8")) as PriceTable;
  if (raw.currency !== "USD" || !raw.models || typeof raw.retrieved !== "string") {
    throw new Error(`${path} is not a price table (needs currency USD, retrieved date and models)`);
  }
  for (const [name, p] of Object.entries(raw.models)) {
    if (!(p.inputPerMTok >= 0) || !(p.outputPerMTok >= 0) || (p.cachedInputPerMTok !== undefined && !(p.cachedInputPerMTok >= 0))) {
      throw new Error(`price for ${name} has a missing or negative rate`);
    }
    if (!p.source) throw new Error(`price for ${name} has no source URL`);
  }
  return raw;
}

// Tokens times rate. Cached tokens are part of promptTokens, so they are taken out of the full-rate
// part and billed at the cached rate. Numbers that cannot be true throw instead of quietly pricing.
export function costOf(u: Usage, p: ModelPrice): number {
  const cached = u.cachedTokens ?? 0;
  if (u.promptTokens < 0 || u.completionTokens < 0 || cached < 0) throw new RangeError("negative token count");
  if (cached > u.promptTokens) throw new RangeError(`cached tokens ${cached} exceed prompt tokens ${u.promptTokens}`);
  const cachedRate = p.cachedInputPerMTok ?? p.inputPerMTok;
  return ((u.promptTokens - cached) * p.inputPerMTok + cached * cachedRate + u.completionTokens * p.outputPerMTok) / 1_000_000;
}
