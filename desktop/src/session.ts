// LIFESPAN: permanent
// A scripted agent session for the desktop console. It runs the real loop from ../../src/loop.ts with a
// scripted model, and puts a human approval in front of every tool call the model asks for. The window
// shows the event log this file emits, and its Approve and Stop buttons call approve() and stop().
import { runAgent } from "../../src/loop.ts";
import type { LoopEvent, RunResult } from "../../src/loop.ts";
import { ModelError, script, ScriptedModel } from "../../src/model.ts";
import type { ChatOptions, ChatResult, Message, ModelClient, ToolSpec } from "../../src/model.ts";
import { standardRegistry } from "../../src/tools.ts";

export type SessionStatus = "idle" | "running" | "awaiting_approval" | "done" | "failed" | "stopped";

export type ConsoleEvent = {
  seq: number;
  at: number;
  kind: "session_started" | "model_proposed" | "awaiting_approval" | "approved" | "tool_result" | "answer" | "loop_event" | "stopped" | "failed";
  text: string;
};

export interface Pending {
  tool: string;
  args: Record<string, unknown>;
}

export interface SessionState {
  status: SessionStatus;
  pending: Pending | null;
}

export const SESSION_PROMPT = "How long are audit logs kept, and what is that number of days times 2?";

// What the scripted model does, in order: look the policy up, do the arithmetic, then answer.
export function scriptedSteps() {
  return [
    script.toolCall("lookup", { query: "audit logs retention" }, "c1"),
    script.toolCall("calculator", { expression: "400 * 2" }, "c2"),
    script.text("Audit logs are kept for 400 days, and 400 days times 2 is 800 days."),
  ];
}

export function argsText(args: Record<string, unknown>): string {
  return Object.entries(args)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(", ");
}

export function describeLoopEvent(e: LoopEvent): string {
  switch (e.type) {
    case "run_start":
      return `run_start, ${e.offered} tools offered`;
    case "transition":
      return `transition ${e.from} to ${e.to}${e.reason ? ` (${e.reason})` : ""}`;
    case "model_call":
      return `model_call attempt ${e.attempt}`;
    case "model_reply":
      return `model_reply step ${e.step}, ${e.toolCalls} tool call${e.toolCalls === 1 ? "" : "s"}`;
    case "tool_requested":
      return `tool_requested ${e.name}`;
    case "tool_executed":
      return `tool_executed ${e.name}${e.stubbed ? " (stubbed)" : ""}`;
    default:
      return e.type;
  }
}

class Stopped extends Error {}

interface GateHooks {
  stepDelayMs: number;
  proposed: (p: Pending) => void;
  approved: (p: Pending) => void;
  toolResult: (name: string, output: string) => void;
}

// A model client that stops at every tool call the inner model proposes and waits for a person. The
// loop's per call timeout would end a slow human, so the session sets that timeout very long.
class ApprovalGate implements ModelClient {
  private waiting: { resolve: () => void; reject: (e: Error) => void } | null = null;
  private stopped = false;
  private readonly inner: ModelClient;
  private readonly hooks: GateHooks;
  private toolMessagesSeen = 0;
  constructor(inner: ModelClient, hooks: GateHooks) {
    this.inner = inner;
    this.hooks = hooks;
  }

  approve(): boolean {
    const w = this.waiting;
    if (!w) return false;
    this.waiting = null;
    w.resolve();
    return true;
  }

  stop(): void {
    this.stopped = true;
    const w = this.waiting;
    this.waiting = null;
    w?.reject(new Stopped("stopped by the operator"));
  }

  async chat(messages: Message[], tools: ToolSpec[], options: ChatOptions): Promise<ChatResult> {
    if (this.hooks.stepDelayMs > 0) await new Promise((r) => setTimeout(r, this.hooks.stepDelayMs));
    if (this.stopped) throw new ModelError("http", "stopped by the operator", 499);
    // A tool message in the history is a tool that ran after the last approval: show it as it arrives.
    const toolMessages = messages.filter((m) => m.role === "tool");
    for (const m of toolMessages.slice(this.toolMessagesSeen)) this.hooks.toolResult(m.toolName ?? "tool", m.content);
    this.toolMessagesSeen = toolMessages.length;
    const reply = await this.inner.chat(messages, tools, options);
    for (const call of reply.toolCalls) {
      const pending: Pending = { tool: call.name, args: call.arguments };
      // A stop that landed while the inner model was answering must not be lost: nobody would ever approve.
      if (this.stopped) throw new ModelError("http", "stopped by the operator", 499);
      this.hooks.proposed(pending);
      try {
        await new Promise<void>((resolve, reject) => {
          this.waiting = { resolve, reject };
        });
      } catch {
        throw new ModelError("http", "stopped by the operator", 499);
      }
      this.hooks.approved(pending);
    }
    return reply;
  }
}

export interface SessionOptions {
  emit: (e: ConsoleEvent) => void;
  // Pause before each model step so a person can read the log. Tests set 0.
  stepDelayMs?: number;
  now?: () => number;
}

export class AgentSession {
  private state: SessionState = { status: "idle", pending: null };
  private seq = 0;
  private gate: ApprovalGate | null = null;
  private readonly opts: SessionOptions;
  finished: Promise<void> = Promise.resolve();

  constructor(opts: SessionOptions) {
    this.opts = opts;
  }

  get snapshot(): SessionState {
    return { ...this.state };
  }

  private log(kind: ConsoleEvent["kind"], text: string): void {
    this.opts.emit({ seq: this.seq++, at: (this.opts.now ?? Date.now)(), kind, text });
  }

  private set(status: SessionStatus, pending: Pending | null = null): void {
    this.state = { status, pending };
  }

  start(): boolean {
    if (this.state.status === "running" || this.state.status === "awaiting_approval") return false;
    this.seq = 0;
    this.set("running");
    this.log("session_started", `prompt: ${SESSION_PROMPT}`);
    const gate = new ApprovalGate(new ScriptedModel(scriptedSteps()), {
      stepDelayMs: this.opts.stepDelayMs ?? 350,
      proposed: (p) => {
        this.set("awaiting_approval", p);
        this.log("model_proposed", `model asks to run ${p.tool}(${argsText(p.args)})`);
        this.log("awaiting_approval", `waiting for a person to approve ${p.tool}`);
      },
      approved: (p) => {
        this.set("running");
        this.log("approved", `approved ${p.tool}`);
      },
      toolResult: (name, output) => this.log("tool_result", `${name} returned: ${output}`),
    });
    this.gate = gate;
    this.finished = this.run(gate);
    return true;
  }

  approve(): boolean {
    return this.state.status === "awaiting_approval" && (this.gate?.approve() ?? false);
  }

  stop(): boolean {
    if (this.state.status !== "running" && this.state.status !== "awaiting_approval") return false;
    this.gate?.stop();
    return true;
  }

  private async run(gate: ApprovalGate): Promise<void> {
    let result: RunResult;
    try {
      result = await runAgent({
        model: gate,
        registry: standardRegistry(5),
        prompt: SESSION_PROMPT,
        config: { callTimeoutMs: 3_600_000, totalTimeoutMs: 3_600_000, maxSteps: 6 },
      });
    } catch (e) {
      this.set("failed");
      this.log("failed", `session crashed: ${(e as Error).message}`);
      return;
    }
    for (const e of result.events) this.log("loop_event", describeLoopEvent(e));
    const s = result.state;
    if (s.kind === "done") {
      this.set("done");
      this.log("answer", s.answer);
    } else if (s.detail.includes("stopped by the operator")) {
      this.set("stopped");
      this.log("stopped", "session stopped by the operator");
    } else {
      this.set("failed");
      this.log("failed", `run failed: ${s.reason}, ${s.detail}`);
    }
  }
}
