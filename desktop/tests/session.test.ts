// LIFESPAN: permanent
// The session without a window: approval gate, stop, event order and a second run. Run with `npm test` in desktop/.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AgentSession } from "../src/session.ts";
import type { ConsoleEvent, SessionStatus } from "../src/session.ts";

function make() {
  const events: ConsoleEvent[] = [];
  const session = new AgentSession({ emit: (e) => events.push(e), stepDelayMs: 0 });
  return { session, events };
}

// Wait for a condition on the session, polling in short steps with a hard limit.
async function until(what: string, cond: () => boolean, limitMs = 3000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > limitMs) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

const status = (s: AgentSession): SessionStatus => s.snapshot.status;

describe("agent console session", () => {
  it("stops at the first tool call and runs nothing until it is approved", async () => {
    const { session, events } = make();
    assert.equal(session.start(), true);
    await until("first proposal", () => status(session) === "awaiting_approval");
    assert.equal(session.snapshot.pending?.tool, "lookup");
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(status(session), "awaiting_approval", "still waiting, nobody approved");
    assert.equal(events.some((e) => e.kind === "tool_result"), false, "no tool ran before approval");
    assert.equal(events.some((e) => e.kind === "approved"), false);
    session.stop();
    await session.finished;
  });

  it("approving both calls ends in the scripted answer with the tool results in order", async () => {
    const { session, events } = make();
    session.start();
    await until("lookup proposed", () => session.snapshot.pending?.tool === "lookup");
    assert.equal(session.approve(), true);
    await until("calculator proposed", () => session.snapshot.pending?.tool === "calculator");
    assert.equal(session.approve(), true);
    await session.finished;
    assert.equal(status(session), "done");
    const kinds = events.map((e) => e.kind);
    assert.deepEqual(
      kinds.filter((k) => k !== "loop_event"),
      ["session_started", "model_proposed", "awaiting_approval", "approved", "tool_result", "model_proposed", "awaiting_approval", "approved", "tool_result", "answer"],
    );
    const results = events.filter((e) => e.kind === "tool_result").map((e) => e.text);
    assert.match(results[0]!, /^lookup returned: retention-policy: Audit logs are kept for 400 days/);
    assert.equal(results[1], "calculator returned: 800");
    assert.match(events.at(-1)!.text, /800 days/);
    assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i), "sequence numbers run 0, 1, 2 with no gap");
    assert.ok(events.some((e) => e.text === "transition running to tool_pending"), "the loop's own event log is in the console");
  });

  it("approve does nothing when no call is waiting", async () => {
    const { session } = make();
    assert.equal(session.approve(), false, "idle");
    session.start();
    assert.equal(session.approve(), false, "running but nothing proposed yet is not an approval");
    session.stop();
    await session.finished;
    assert.equal(session.approve(), false, "stopped");
  });

  it("stop while a call waits ends the run as stopped and never runs that tool", async () => {
    const { session, events } = make();
    session.start();
    await until("lookup proposed", () => status(session) === "awaiting_approval");
    assert.equal(session.stop(), true);
    await session.finished;
    assert.equal(status(session), "stopped");
    assert.equal(events.some((e) => e.kind === "tool_result"), false);
    assert.equal(events.at(-1)!.kind, "stopped");
    assert.equal(events.some((e) => e.kind === "answer"), false);
  });

  it("stop after the first approval keeps the second tool from running", async () => {
    const { session, events } = make();
    session.start();
    await until("lookup proposed", () => session.snapshot.pending?.tool === "lookup");
    session.approve();
    await until("calculator proposed", () => session.snapshot.pending?.tool === "calculator");
    session.stop();
    await session.finished;
    assert.equal(status(session), "stopped");
    const ran = events.filter((e) => e.kind === "tool_result").map((e) => e.text);
    assert.deepEqual(ran.length, 1);
    assert.match(ran[0]!, /^lookup/);
  });

  it("a second start while running is refused, and a finished session can start again", async () => {
    const { session, events } = make();
    assert.equal(session.start(), true);
    assert.equal(session.start(), false);
    session.stop();
    await session.finished;
    events.length = 0;
    assert.equal(session.start(), true);
    await until("proposal again", () => status(session) === "awaiting_approval");
    assert.equal(events[0]!.seq, 0, "the log numbering starts over");
    session.stop();
    await session.finished;
  });

  it("stop is refused when nothing is running", () => {
    const { session } = make();
    assert.equal(session.stop(), false);
  });
});
