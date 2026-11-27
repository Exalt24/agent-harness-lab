import type { ChatOptions, ModelClient, Usage } from "../model.ts";

// Route a task to a cheap model and escalate to a premium one when the cheap answer cannot be trusted.
// Two separate pieces: a classifier that sends obviously hard prompts straight to the premium model,
// and an escalation rule that checks the cheap model's answer before it is accepted.

export const ESCALATE_TOKEN = "ESCALATE";

export interface RouteTask {
  id: string;
  prompt: string;
  // The answer must match this to be accepted from the cheap model.
  format: RegExp;
}

// Fixed in advance and never tuned against the benchmark results. A prompt is treated as complex when
// it is long or when it carries the words that rule sets and constraints carry.
export const COMPLEX_LENGTH = 650;
export const COMPLEX_CUES = /\b(policy|rules?|clues?|unless|depends on|can only start|restocking|per task|critical)\b/i;

export function looksComplex(prompt: string): boolean {
  return prompt.length > COMPLEX_LENGTH || COMPLEX_CUES.test(prompt);
}

// Why a cheap answer is not accepted, or null when it is. The model is told to reply ESCALATE when it
// is unsure; a reply in the wrong shape is treated the same way.
export function escalationReason(answer: string, format: RegExp): string | null {
  const a = answer.trim();
  if (a === "") return "empty answer";
  if (a.toUpperCase().startsWith(ESCALATE_TOKEN)) return "the model asked to escalate";
  if (!format.test(a)) return "answer is not in the required shape";
  return null;
}

export interface RouteOutcome {
  answer: string;
  tier: "cheap" | "premium";
  escalated: boolean;
  reason: string | null;
  usage: Usage[];
}

export interface RouteDeps {
  cheap: ModelClient;
  premium: ModelClient;
  options: ChatOptions;
  system: string;
  // With the classifier off, every task tries the cheap model first.
  useClassifier: boolean;
}

export async function routeTask(task: RouteTask, deps: RouteDeps): Promise<RouteOutcome> {
  const usage: Usage[] = [];
  const ask = async (client: ModelClient, system: string): Promise<string> => {
    const res = await client.chat([{ role: "system", content: system }, { role: "user", content: task.prompt }], [], deps.options);
    usage.push(res.usage);
    return res.message.trim();
  };
  if (deps.useClassifier && looksComplex(task.prompt)) {
    const answer = await ask(deps.premium, deps.system);
    return { answer, tier: "premium", escalated: false, reason: "classified as complex", usage };
  }
  const cheapAnswer = await ask(deps.cheap, `${deps.system}\nIf you are not sure of the answer, reply with the single word ${ESCALATE_TOKEN}.`);
  const why = escalationReason(cheapAnswer, task.format);
  if (why === null) return { answer: cheapAnswer, tier: "cheap", escalated: false, reason: null, usage };
  const answer = await ask(deps.premium, deps.system);
  return { answer, tier: "premium", escalated: true, reason: why, usage };
}
