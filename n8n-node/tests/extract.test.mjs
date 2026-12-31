import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { extractStatement, checkStatement, buildBody } = require("../dist/extract.js");
const { StatementExtract } = require("../dist/nodes/StatementExtract.node.js");

const good = () => ({
  bank_name: "Sample Bank",
  account_last4: "4821",
  period_start: "2026-10-01",
  period_end: "2026-10-31",
  opening_balance: 100.1,
  closing_balance: 100.4,
  transactions: [
    { date: "2026-10-02", description: "Deposit", amount: 0.1 },
    { date: "2026-10-03", description: "Deposit", amount: 0.2 },
  ],
});

const reply = (args, status = 200, headers = {}) =>
  new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ functionCall: { name: "record_statement", args } }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 2 },
    }),
    { status, headers },
  );

const options = (queue, seen = []) => ({
  apiKey: "k",
  model: "m",
  sleep: async (ms) => void seen.push(ms),
  fetchImpl: async (url, init) => {
    seen.push({ url, init });
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return next;
  },
});

test("a statement that adds up passes, in cents so 0.1 plus 0.2 is exact", () => {
  assert.deepEqual(checkStatement(good()), []);
});

test("one misread digit is caught by the balance check", () => {
  const bad = good();
  bad.transactions[1].amount = 0.3;
  assert.deepEqual(checkStatement(bad), ["balances do not reconcile: off by -0.10"]);
});

test("impossible dates, a date outside the period and a long account number are reported", () => {
  const bad = good();
  bad.account_last4 = "123456";
  bad.transactions[0].date = "2026-02-30";
  bad.transactions[1].date = "2026-11-01";
  assert.deepEqual(checkStatement(bad), [
    "account_last4 is not four digits",
    "line 1: date is not a date",
    "line 2: date is outside the statement period",
  ]);
});

test("an empty transaction list and a missing record are problems, never a pass", () => {
  assert.ok(checkStatement({ ...good(), transactions: [] }).includes("no transactions were read"));
  assert.deepEqual(checkStatement(undefined), ["the model returned no record"]);
});

test("the request forces the one tool and sends the file inline", () => {
  const body = buildBody("QUJD", "application/pdf");
  assert.equal(body.toolConfig.functionCallingConfig.mode, "ANY");
  assert.deepEqual(body.contents[0].parts[0], { inlineData: { mimeType: "application/pdf", data: "QUJD" } });
});

test("the key goes in a header and never in the URL", async () => {
  const seen = [];
  await extractStatement("QUJD", "application/pdf", { ...options([reply(good())], seen), apiKey: "secret-key" });
  assert.ok(!seen[0].url.includes("secret-key"));
  assert.equal(seen[0].init.headers["x-goog-api-key"], "secret-key");
});

test("a rate limit is retried after the wait the server asks for", async () => {
  const seen = [];
  const out = await extractStatement("QUJD", "application/pdf", options([new Response("", { status: 429, headers: { "retry-after": "7" } }), reply(good())], seen));
  assert.equal(out.ok, true);
  assert.equal(out.attempts, 2);
  assert.ok(seen.includes(7000));
  assert.deepEqual(out.tokens, { prompt: 10, output: 7 });
});

test("a refused key is not retried", async () => {
  const out = await extractStatement("QUJD", "application/pdf", options([new Response("", { status: 403 })]));
  assert.equal(out.attempts, 1);
  assert.deepEqual(out.problems, ["Gemini answered HTTP 403"]);
});

test("a dead network gives up after the last attempt with the reason", async () => {
  const down = () => new Error("connect ECONNREFUSED");
  const out = await extractStatement("QUJD", "application/pdf", options([down(), down(), down()]));
  assert.equal(out.ok, false);
  assert.equal(out.attempts, 3);
  assert.deepEqual(out.problems, ["connect ECONNREFUSED"]);
});

test("an unsupported file is refused before any call", async () => {
  const seen = [];
  const out = await extractStatement("QUJD", "text/html", options([], seen));
  assert.deepEqual(out.problems, ["unsupported file type text/html"]);
  assert.equal(seen.length, 0);
});

test("the node sends a failed item to the review output instead of dropping it", async () => {
  const items = [{ json: {}, binary: { data: { fileName: "a.html", mimeType: "text/html" } } }, { json: {}, binary: {} }];
  const context = {
    getInputData: () => items,
    getCredentials: async () => ({ apiKey: "k", baseUrl: "" }),
    getNodeParameter: (name) => ({ binaryProperty: "data", model: "m", maxAttempts: 1 })[name],
    helpers: {
      getBinaryDataBuffer: async (i) => {
        if (i === 1) throw new Error("no binary data");
        return Buffer.from("x");
      },
    },
  };
  const [checked, review] = await new StatementExtract().execute.call(context);
  assert.equal(checked.length, 0);
  assert.equal(review.length, 2);
  assert.deepEqual(review[1].json.problems, ["no binary data"]);
});
