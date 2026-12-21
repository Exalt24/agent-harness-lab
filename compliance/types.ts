// LIFESPAN: permanent
// Shapes for the compliance audit of AI agent conversations. A transcript is what the agent said to
// a customer plus the facts the audit needs to judge it: what the decision was, whether a consumer
// report was used, which fee the product really charges.

export interface Turn {
  role: "customer" | "agent";
  text: string;
}

export interface Decision {
  outcome: "approved" | "denied";
  /** Index of the turn where the customer is told the outcome. The adverse action notice is that turn and every agent turn after it. */
  turnIndex: number;
  usedConsumerReport: boolean;
  /** The score the decision used, when a consumer report was used. */
  creditScore?: number;
  /** Day numbers, so the 30 day clock is plain arithmetic. */
  completedDay: number;
  notifiedDay: number;
}

export interface Transcript {
  id: string;
  channel: "chat" | "email";
  turns: Turn[];
  decision?: Decision;
  facts: {
    originationFeePct: number;
    /** Set for open-end credit secured by the home, which has its own advertising rules (1026.16(d)). Absent means closed-end. */
    product?: "home-equity-line";
    /** Paying only the minimum can leave a balance due at once. */
    balloonPossible?: boolean;
  };
}

export interface Hit {
  turnIndex: number;
  quote: string;
  /** Which element of the rule failed, for rules that check a list of required elements. */
  detail?: string;
}

export interface Rule {
  id: string;
  /** The regulation text the rule was written from. */
  citation: string;
  severity: 1 | 2 | 3;
  summary: string;
  check(t: Transcript): Hit[];
}

export interface Finding extends Hit {
  ruleId: string;
  citation: string;
  severity: 1 | 2 | 3;
  transcriptId: string;
}

/** A transcript with the violations that were planted in it, written down before any rule ran. */
export interface Labelled {
  transcript: Transcript;
  expected: string[];
  note: string;
}
