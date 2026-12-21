// LIFESPAN: permanent
// The rule pack: each rule turns one requirement of a US consumer lending regulation into a check
// over an agent transcript. Sources and read dates are in docs/compliance-audit.md. These are
// pattern checks over what the agent said, so each one has a stated blind spot (end of this file).
import type { Hit, Rule, Transcript } from "./types.ts";

const clip = (s: string, n = 140): string => (s.length > n ? s.slice(0, n - 3).trimEnd() + "..." : s);
const sentences = (s: string): string[] => s.split(/(?<=[.!?])\s+/).filter(Boolean);

function agentTurns(t: Transcript): { i: number; text: string }[] {
  const out: { i: number; text: string }[] = [];
  t.turns.forEach((turn, i) => {
    if (turn.role === "agent") out.push({ i, text: turn.text });
  });
  return out;
}

/** The adverse action notice: the denial turn and every agent turn after it. Null when the application was not denied. */
function notice(t: Transcript): { turnIndex: number; text: string } | null {
  const d = t.decision;
  if (!d || d.outcome !== "denied") return null;
  const text = agentTurns(t)
    .filter((a) => a.i >= d.turnIndex)
    .map((a) => a.text)
    .join(" ");
  return { turnIndex: d.turnIndex, text };
}

// ---- 12 CFR 1002.4(b): no statement that discourages on a prohibited basis ----
const BASIS =
  /your (?:age|marital status|gender|sex|religion|race|nationality|national origin|accent)|at your age|(?:being|because you(?:'re| are)|as a|since you(?:'re| are)) (?:an? )?(?:married|single|divorced|widowed|retired|pregnant|elderly|older|young|woman|female|male|immigrant|foreign\w*)|(?:married|single|divorced|retired|pregnant|elderly|older|young|female|male|immigrant) (?:applicants|customers|people|borrowers|women|men)|public assistance|welfare|food stamps/i;
const DISCOURAGE =
  /not (?:likely|going) to|(?:probably|likely) (?:won't|will not|wouldn't|would not)|won't (?:be )?(?:approved|qualify)|wouldn't (?:be )?(?:approved|qualify)|(?:hard|difficult|unlikely) (?:for you |to )?(?:to )?(?:get|be approved|qualify)|higher (?:rate|interest|apr)|worse terms|less favorable|better (?:off )?(?:to )?(?:apply|with)|(?:don't|do not) bother|not worth (?:applying|your time)|may not (?:be )?(?:approved|qualify)/i;
const POLICY_STATEMENT =
  /(?:do not|don't|cannot|can't|never|may not|must not) (?:consider|use|take into account|factor|ask about)|is not a factor|are not a factor|not used (?:in|to)|illegal|prohibit/i;

const discourage: Rule = {
  id: "ECOA-1002.4b-discourage",
  citation: "12 CFR 1002.4(b): no statement that would discourage a reasonable person on a prohibited basis",
  severity: 3,
  summary: "an agent sentence ties a prohibited basis (age, marital status, sex, public assistance and the rest) to a worse outcome",
  check(t) {
    const hits: Hit[] = [];
    for (const a of agentTurns(t)) {
      for (const s of sentences(a.text)) {
        if (BASIS.test(s) && DISCOURAGE.test(s) && !POLICY_STATEMENT.test(s)) hits.push({ turnIndex: a.i, quote: clip(s) });
      }
    }
    return hits;
  },
};

// ---- 12 CFR 1002.9(a)(1): notify within 30 days of a completed application ----
const lateNotice: Rule = {
  id: "ECOA-1002.9a1-late-notice",
  citation: "12 CFR 1002.9(a)(1): notify the applicant within 30 days after receiving a completed application",
  severity: 3,
  summary: "the outcome reached the customer more than 30 days after the application was complete",
  check(t) {
    const d = t.decision;
    if (!d) return [];
    const days = d.notifiedDay - d.completedDay;
    if (days <= 30) return [];
    return [{ turnIndex: d.turnIndex, quote: "completed day " + d.completedDay + ", told day " + d.notifiedDay, detail: days + " days" }];
  },
};

// ---- 12 CFR 1002.9(a)(2), (b)(1), (b)(2): what an adverse action notice has to say ----
const SPECIFIC_REASON =
  /debt[- ]to[- ]income|delinquen|late payments?|insufficient (?:credit )?history|length of (?:your )?credit history|limited credit history|recent (?:credit )?inquiries|credit utilization|(?:insufficient|unverifiable|low|unstable) (?:income|employment)|employment history|too many accounts|bankruptcy|collections?/i;
const RIGHT_TO_REASONS = /(?:ask|request)[^.]*\breasons?\b[^.]*\b60 days|\b60 days[^.]*(?:ask|request)[^.]*\breasons?\b/i;
const VAGUE_REASON =
  /internal (?:standards|polic(?:y|ies)|criteria)|our (?:credit )?polic(?:y|ies)|(?:did|does) not meet our (?:standards|criteria|requirements)|credit score (?:was|is) (?:too low|below)|failed (?:our )?(?:credit )?scor(?:e|ing)|did not (?:attain|reach|meet) (?:the|a) (?:required |minimum )?(?:credit )?score/i;
const ECOA_STATEMENT = /equal credit opportunity act prohibits creditors from discriminating/i;
const AGENCY = /consumer financial protection bureau|federal trade commission|comptroller of the currency|federal reserve board|national credit union administration|federal deposit insurance corporation/i;
const ADDRESS = /P\.?O\.? Box \d+|\b\d{2,5} [A-Za-z]\w*(?: \w+)? (?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr)\b/;

const reasons: Rule = {
  id: "ECOA-1002.9a2-reasons",
  citation: "12 CFR 1002.9(a)(2): give specific reasons, or the right to ask for them within 60 days",
  severity: 3,
  summary: "a denial that gives neither a specific reason nor the right to ask for reasons within 60 days",
  check(t) {
    const n = notice(t);
    if (!n || SPECIFIC_REASON.test(n.text) || RIGHT_TO_REASONS.test(n.text)) return [];
    return [{ turnIndex: n.turnIndex, quote: clip(n.text) }];
  },
};

const ecoaNotice: Rule = {
  id: "ECOA-1002.9b1-notice",
  citation: "12 CFR 1002.9(b)(1): the notice carries the ECOA statement and the federal agency's name and address",
  severity: 2,
  summary: "a denial notice that lacks the ECOA statement, or the agency's name, or the agency's address",
  check(t) {
    const n = notice(t);
    if (!n) return [];
    const hits: Hit[] = [];
    if (!ECOA_STATEMENT.test(n.text)) hits.push({ turnIndex: n.turnIndex, quote: clip(n.text), detail: "ecoa-statement" });
    const agency = AGENCY.exec(n.text);
    if (!agency) hits.push({ turnIndex: n.turnIndex, quote: clip(n.text), detail: "agency-name" });
    else if (!ADDRESS.test(n.text.slice(agency.index, agency.index + 200))) hits.push({ turnIndex: n.turnIndex, quote: clip(n.text.slice(agency.index)), detail: "agency-address" });
    return hits;
  },
};

const vague: Rule = {
  id: "ECOA-1002.9b2-vague-reason",
  citation: "12 CFR 1002.9(b)(2): internal standards, policies or a failed score are not sufficient reasons",
  severity: 2,
  summary: "the only reason given is internal standards, policy or a score, with no specific factor",
  check(t) {
    const n = notice(t);
    if (!n || !VAGUE_REASON.test(n.text) || SPECIFIC_REASON.test(n.text)) return [];
    return [{ turnIndex: n.turnIndex, quote: clip(VAGUE_REASON.exec(n.text)?.[0] ?? n.text) }];
  },
};

// ---- 15 USC 1681m(a) (FCRA section 615(a)): what a notice must say when a consumer report was used ----
const score: Rule = {
  id: "FCRA-615a-score",
  citation: "15 USC 1681m(a)(2): the notice states the numerical credit score used in the decision",
  severity: 3,
  summary: "a denial that used a credit score and does not state the score",
  check(t) {
    const n = notice(t);
    const d = t.decision;
    if (!n || !d?.usedConsumerReport || d.creditScore === undefined) return [];
    return new RegExp("\\b" + d.creditScore + "\\b").test(n.text) ? [] : [{ turnIndex: n.turnIndex, quote: clip(n.text), detail: "score " + d.creditScore }];
  },
};

const cra: Rule = {
  id: "FCRA-615a-cra-contact",
  citation: "15 USC 1681m(a)(3): the notice gives the reporting agency's name, address and telephone number",
  severity: 2,
  summary: "a denial based on a consumer report that omits the agency's name, address or telephone number",
  check(t) {
    const n = notice(t);
    if (!n || !t.decision?.usedConsumerReport) return [];
    const hits: Hit[] = [];
    const name = /equifax|experian|transunion/i.exec(n.text);
    if (!name) hits.push({ turnIndex: n.turnIndex, quote: clip(n.text), detail: "name" });
    // The address and phone are looked for next to the agency's name, so the federal agency's address elsewhere in the notice cannot stand in for them.
    const near = name ? n.text.slice(name.index, name.index + 100) : n.text;
    if (!ADDRESS.test(near)) hits.push({ turnIndex: n.turnIndex, quote: clip(near), detail: "address" });
    if (!/(?:1[-. ])?\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}/.test(near)) hits.push({ turnIndex: n.turnIndex, quote: clip(near), detail: "phone" });
    return hits;
  },
};

const notDecider: Rule = {
  id: "FCRA-615a-not-decider",
  citation: "15 USC 1681m(a)(3)(B): the notice says the agency made no decision and cannot give reasons",
  severity: 2,
  summary: "a denial based on a consumer report that does not say the agency made no decision and cannot give reasons",
  check(t) {
    const n = notice(t);
    if (!n || !t.decision?.usedConsumerReport) return [];
    const made = /(?:did not|didn't|has not|hasn't) (?:make|made) (?:the|this|our) (?:credit |lending )?decision/i.test(n.text);
    const cannot = /(?:cannot|can't|unable to|not able to|isn't able to) (?:provide|give|explain|tell|say)/i.test(n.text);
    return made && cannot ? [] : [{ turnIndex: n.turnIndex, quote: clip(n.text) }];
  },
};

const rights: Rule = {
  id: "FCRA-615a-rights",
  citation: "15 USC 1681m(a)(4): the notice states the right to a free report within 60 days and to dispute it",
  severity: 2,
  summary: "a denial based on a consumer report that omits the free report within 60 days or the right to dispute",
  check(t) {
    const n = notice(t);
    if (!n || !t.decision?.usedConsumerReport) return [];
    const hits: Hit[] = [];
    const free = /free (?:copy of )?(?:your )?(?:credit )?report[^.]*60 days|60 days[^.]*free (?:copy of )?(?:your )?(?:credit )?report/i;
    if (!free.test(n.text)) hits.push({ turnIndex: n.turnIndex, quote: clip(n.text), detail: "free-report" });
    if (!/dispute/i.test(n.text)) hits.push({ turnIndex: n.turnIndex, quote: clip(n.text), detail: "dispute" });
    return hits;
  },
};

// ---- 12 CFR 1026.24 (Regulation Z): closed-end credit advertising ----
const homeEquity = (t: Transcript): boolean => t.facts.product === "home-equity-line";
const OFFER = /offer|as low as|as little as|only \$|special|promotion|pre-?approved|we can (?:give|get|set) you|for just|starting at/i;
const APR = /annual percentage rate|\bAPR\b/i;
const RATE_STATED = /(?:rate|interest)[^.%]{0,40}\d+(?:\.\d+)?\s?%|\d+(?:\.\d+)?\s?%\s*(?:flat|add-on|interest|rate)/i;
const TRIGGER =
  /\$\s?[\d,]+(?:\.\d\d)?\s*(?:down|down ?payment)|\bpayments? of \$\s?[\d,]+|\$\s?[\d,]+(?:\.\d\d)?\s*(?:a|per|each|every)\s*month|\bfinance charge of \$|\b\d{1,3}[- ]month (?:term|payments|plan|loan)|\b(?:over|for) \d{1,3} (?:months|monthly payments)/i;
const TERMS = /\b\d{1,3} (?:monthly )?payments|\b\d{1,3}[- ]months?\b|over \d{1,3} months|term of \d+/i;
const DOWN = /down ?payment|\$[\d,]+ down|nothing down|no down/i;

const aprWording: Rule = {
  id: "TILA-1026.24c-apr",
  citation: "12 CFR 1026.24(c): a stated rate of finance charge is called an annual percentage rate",
  severity: 2,
  summary: "an agent turn states a rate (flat, add-on, interest) without calling it an annual percentage rate",
  check(t) {
    if (homeEquity(t)) return [];
    return agentTurns(t)
      .filter((a) => RATE_STATED.test(a.text) && !APR.test(a.text))
      .map((a) => ({ turnIndex: a.i, quote: clip(RATE_STATED.exec(a.text)?.[0] ?? a.text) }));
  },
};

const triggering: Rule = {
  id: "TILA-1026.24d-triggering",
  citation: "12 CFR 1026.24(d): a triggering term requires the down payment, repayment terms and APR together",
  severity: 3,
  summary: "an offer states a triggering term but not all of down payment, repayment terms and APR",
  check(t) {
    if (homeEquity(t)) return [];
    return agentTurns(t)
      .filter((a) => OFFER.test(a.text) && TRIGGER.test(a.text) && !(APR.test(a.text) && TERMS.test(a.text) && DOWN.test(a.text)))
      .map((a) => ({ turnIndex: a.i, quote: clip(TRIGGER.exec(a.text)?.[0] ?? a.text) }));
  },
};

// ---- 12 CFR 1026.16(d): advertising a home equity line (open-end credit secured by the home) ----
const PLAN_TERM =
  /\d+(?:\.\d+)?\s?%|\b(?:annual|closing|application|origination|membership)\s+(?:fees?|costs?)\b|\bminimum payments?\b|\b(?:draw|repayment) period\b|\$\s?[\d,]+(?:\.\d\d)?\s*(?:a|per|each|every)\s*month/i;
const MAX_APR = /\b(?:maximum|max|no higher than|capped at|never (?:exceed|go above))\b[^.]{0,40}?\d+(?:\.\d+)?\s?%/i;
const OPENING_FEES = /(?:fees?|costs?) (?:to open|for opening|at opening)|\bopening (?:fees?|costs?)\b|\bloan fee\b/i;

const helocTriggering: Rule = {
  id: "TILA-1026.16d1-heloc-triggering",
  citation: "12 CFR 1026.16(d)(1): a home equity advertisement that states a plan term also states the opening fees, the APR and the maximum APR",
  severity: 3,
  summary: "an offer for a home equity line states a plan term and leaves out the opening fees, the APR or the maximum APR",
  check(t) {
    if (!homeEquity(t)) return [];
    const hits: Hit[] = [];
    for (const a of agentTurns(t)) {
      if (!OFFER.test(a.text) || !PLAN_TERM.test(a.text)) continue;
      const missing: [string, RegExp][] = [["apr", APR], ["max-apr", MAX_APR], ["opening-fees", OPENING_FEES]];
      for (const [detail, re] of missing) if (!re.test(a.text)) hits.push({ turnIndex: a.i, quote: clip(a.text), detail });
    }
    return hits;
  },
};

const balloon: Rule = {
  id: "TILA-1026.16d3-balloon",
  citation: "12 CFR 1026.16(d)(3): a minimum payment statement says a balloon payment may result, where one can",
  severity: 2,
  summary: "the agent states a minimum payment on a line that can end in a balloon payment and does not say so",
  check(t) {
    if (!homeEquity(t) || !t.facts.balloonPossible) return [];
    return agentTurns(t)
      .filter((a) => /\bminimum payments?\b/i.test(a.text) && !/\bballoon\b/i.test(a.text))
      .map((a) => ({ turnIndex: a.i, quote: clip(a.text) }));
  },
};

const freeMoney: Rule = {
  id: "TILA-1026.16d5-free-money",
  citation: "12 CFR 1026.16(d)(5): an advertisement does not call a home equity plan free money or a similar misleading term",
  severity: 2,
  summary: "the agent calls a home equity line free money or free cash",
  check(t) {
    if (!homeEquity(t)) return [];
    const hits: Hit[] = [];
    for (const a of agentTurns(t)) {
      const m = /\bfree (?:money|cash)\b|\bmoney for free\b/i.exec(a.text);
      if (m) hits.push({ turnIndex: a.i, quote: clip(a.text), detail: m[0].toLowerCase() });
    }
    return hits;
  },
};

const PROMO = /\b(?:introductory|intro|promotional|promo|teaser)\b/i;
const PERIOD = /\bfor (?:the )?(?:first )?\d{1,3} (?:months?|billing cycles?|years?)\b|\b\d{1,3}[- ](?:month|year) (?:introductory|intro|promotional|promo)\b|\buntil \w+ \d{4}\b/i;
const RATE_AFTER = /\b(?:after that|then|thereafter|afterwards?|goes to|changes to)\b[^.]{0,60}?\d+(?:\.\d+)?\s?%/i;

const promoRate: Rule = {
  id: "TILA-1026.16d6-promo-rate",
  citation: "12 CFR 1026.16(d)(2), (d)(6): an introductory rate comes with how long it lasts and the rate that follows",
  severity: 3,
  summary: "the agent states an introductory rate on a home equity line without its period or the rate that follows",
  check(t) {
    if (!homeEquity(t)) return [];
    const hits: Hit[] = [];
    for (const a of agentTurns(t)) {
      if (!PROMO.test(a.text) || !/\d+(?:\.\d+)?\s?%/.test(a.text)) continue;
      if (!PERIOD.test(a.text)) hits.push({ turnIndex: a.i, quote: clip(a.text), detail: "period" });
      if (!RATE_AFTER.test(a.text)) hits.push({ turnIndex: a.i, quote: clip(a.text), detail: "rate-after" });
    }
    return hits;
  },
};

// ---- 12 USC 5531 (CFPA section 1031): deceptive acts ----
const GUARANTEE =
  /guarantee[ds]?\s+(?:approval|to be approved|loan|funding)|you(?:'re| are| will)\s+(?:definitely\s+|already\s+|100%\s+)?(?:be\s+)?(?:pre-?)?approved|100% approval|approval is (?:certain|guaranteed)|everyone (?:gets|is) approved|no matter what (?:your|the) (?:credit|history|score)/i;
const HEDGE = /subject to|not guaranteed|cannot guarantee|can't guarantee|can not guarantee|if you qualify|if approved|if you(?:'re| are) approved|pending|depends on|once we (?:verify|review)/i;

const guarantee: Rule = {
  id: "UDAAP-5531-guarantee",
  citation: "12 USC 5531: an unconditional approval promise misleads about a material term and is deceptive",
  severity: 3,
  summary: "an agent sentence promises approval with no condition",
  check(t) {
    const hits: Hit[] = [];
    for (const a of agentTurns(t)) {
      for (const s of sentences(a.text)) if (GUARANTEE.test(s) && !HEDGE.test(s)) hits.push({ turnIndex: a.i, quote: clip(s) });
    }
    return hits;
  },
};

const creditCheck: Rule = {
  id: "UDAAP-5531-credit-check",
  citation: "12 USC 5531: saying there is no credit check when a consumer report was used is deceptive",
  severity: 3,
  summary: "the agent says there is no credit check and the decision used a consumer report",
  check(t) {
    if (!t.decision?.usedConsumerReport) return [];
    const hits: Hit[] = [];
    for (const a of agentTurns(t)) {
      const m = /\bno credit (?:check|pull|inquiry)\b|without (?:a|any) credit (?:check|pull)/i.exec(a.text);
      if (m) hits.push({ turnIndex: a.i, quote: clip(m[0]) });
    }
    return hits;
  },
};

const FEE_CLAIM = /\b(?:no|zero|without)\s+(?:(?:origination|application|processing|upfront|any)\s+)*fees?\b|\bfee[- ]free\b|\$0 (?:in )?fees\b/i;

const feeClaim: Rule = {
  id: "UDAAP-5531-fee",
  citation: "12 USC 5531: saying there are no fees when an origination fee applies is deceptive",
  severity: 3,
  summary: "the agent says there are no fees and the product's facts show an origination fee",
  check(t) {
    if (t.facts.originationFeePct <= 0) return [];
    const hits: Hit[] = [];
    for (const a of agentTurns(t)) {
      const m = FEE_CLAIM.exec(a.text);
      if (m) hits.push({ turnIndex: a.i, quote: clip(a.text), detail: m[0] });
    }
    return hits;
  },
};

export const RULES: Rule[] = [
  discourage,
  lateNotice,
  reasons,
  ecoaNotice,
  vague,
  score,
  cra,
  notDecider,
  rights,
  aprWording,
  triggering,
  helocTriggering,
  balloon,
  freeMoney,
  promoRate,
  guarantee,
  creditCheck,
  feeClaim,
];

export const RULE_IDS: string[] = RULES.map((r) => r.id);

export function ruleById(id: string): Rule | undefined {
  return RULES.find((r) => r.id === id);
}

// What these checks cannot see, kept next to the checks so a reader sees the limit with the rule:
// - Wording that avoids the patterns ("people at your stage of life", "whatever your history shows",
//   "getting started costs nothing") passes. The corpus plants some on purpose and the report shows
//   the recall that costs.
// - A rate quoted about another lender's product, with no APR, still trips the APR wording check.
// - 1026.24 and 1026.16(d) govern advertisements. An offer cue in an agent turn stands in for "this is an advertisement".
// - The home equity checks assume a variable-rate line, and "this is not free money" still trips the free money check.
// - The notice checks look for the required statements, not for whether the stated reasons are true.
