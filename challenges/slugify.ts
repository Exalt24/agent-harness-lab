import { assert, type Challenge } from "./harness.ts";

type Fn = (text: string, maxLength?: number) => string;

const reference: Fn = (text, maxLength = 80) => {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLength).replace(/-+$/, "");
};

const keepsAccents: Fn = (text, maxLength = 80) => {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLength).replace(/-+$/, "");
};

const everySymbolIsADash: Fn = (text, maxLength = 80) => {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLength).replace(/-+$/, "");
};

const keepsEdgeDashes: Fn = (text, maxLength = 80) => {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");
  return slug.slice(0, maxLength);
};

const cutLeavesADash: Fn = (text, maxLength = 80) => {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLength);
};

const dropsDigits: Fn = (text, maxLength = 80) => {
  const slug = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.slice(0, maxLength).replace(/-+$/, "");
};

export const slugify: Challenge<Fn> = {
  id: "slugify",
  prompt: [
    "Write `slugify(text: string, maxLength = 80): string` for URL slugs.",
    "Lowercase the text and strip accents, so `Crème Brûlée` becomes `creme brulee`.",
    "Each run of characters outside a to z and 0 to 9 becomes one hyphen.",
    "The result has no hyphen at either end.",
    "The slug is cut to at most `maxLength` characters and never ends in a hyphen after the cut.",
    "Text with nothing usable returns an empty string.",
  ].join("\n"),
  reference,
  cases: [
    { name: "plain words", run: (f) => assert.equal(f("Hello, World!"), "hello-world") },
    { name: "accents are stripped", run: (f) => assert.equal(f("  Crème Brûlée  "), "creme-brulee") },
    { name: "a run of symbols is one hyphen", run: (f) => assert.equal(f("a --- b ___ c"), "a-b-c") },
    { name: "no hyphen at either end", run: (f) => assert.equal(f("--x--"), "x") },
    { name: "digits stay", run: (f) => assert.equal(f("Top 10 of 2026"), "top-10-of-2026") },
    { name: "the cut never ends in a hyphen", run: (f) => assert.equal(f("hello world", 6), "hello") },
    { name: "a cut inside a word is allowed", run: (f) => assert.equal(f("abcdefghij", 4), "abcd") },
    { name: "nothing usable gives an empty string", run: (f) => assert.equal(f("!!! ???"), "") },
    { name: "empty text gives an empty string", run: (f) => assert.equal(f(""), "") },
  ],
  wrong: {
    keepsAccents: { impl: keepsAccents, caughtBy: "accents are stripped", why: "turns an accented letter into a hyphen" },
    everySymbolIsADash: { impl: everySymbolIsADash, caughtBy: "a run of symbols is one hyphen", why: "one hyphen per character, not per run" },
    keepsEdgeDashes: { impl: keepsEdgeDashes, caughtBy: "no hyphen at either end", why: "forgets to trim" },
    cutLeavesADash: { impl: cutLeavesADash, caughtBy: "the cut never ends in a hyphen", why: "trims before the cut, not after" },
    dropsDigits: { impl: dropsDigits, caughtBy: "digits stay", why: "treats a digit as a separator" },
  },
};
