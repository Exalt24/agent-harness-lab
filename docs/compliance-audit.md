# Compliance audit of AI agent conversations

A rule pack, a sampler, a findings store in SQLite and a report, for auditing what an AI agent says to a customer against US consumer lending rules. It lives in `compliance/` and runs on a synthetic corpus of 109 labelled conversations.

```bash
node compliance/run.ts --seed 7 --quota 12 --denied 16 --db findings.db --out report.md
npm test          # compliance tests are in tests/compliance.test.ts
npm run mutants   # the compliance mutants are the cmp- ones
```

## What it does

1. **Rules.** 18 checks in `compliance/rules.ts`, each written from a named regulation (table below). A rule reads one transcript and returns hits with the turn and the quote.
2. **Sampling.** `compliance/sampler.ts` groups conversations into strata (channel and outcome), takes a quota from each with a seeded shuffle, and gives the same sample for the same seed whatever order the corpus arrives in. `--denied` gives denials a larger quota than approvals, because a denial carries a notice the regulation dictates.
3. **Findings store.** `compliance/store.ts` keeps runs, findings and an event log in SQLite. A finding goes open, assigned, remediated, verified, or is closed as a false positive. Assigning needs an owner and a due date, a remediation or a false positive needs a note, and verified is reached only by `verifyFix`, which re-runs the rule on a retest conversation. A fix whose retest still fails reopens the finding and clears its owner.
4. **SQL.** `compliance/queries.ts` holds the queries the report is built from: open by severity, findings per rule and per 100 audited, aging, fixes sent back by a retest, days to verify. They are plain SQL and run in any SQLite client against the `--db` file.
5. **Report.** `compliance/report.ts` writes scope, sample, findings, what is still open, and the rules' recall and precision against the planted violations, each rate with counts and a Wilson interval.

## The rules and where each comes from

Each rule was written from the regulation text, read on 2026-12-19 (the home equity rules on 2026-12-22). The citation string in each rule is the paragraph it implements.

| Rule | Requirement | Source |
|---|---|---|
| `ECOA-1002.4b-discourage` | No statement that would discourage a reasonable person from applying on a prohibited basis | [12 CFR 1002.4](https://www.ecfr.gov/current/title-12/chapter-X/part-1002/section-1002.4) |
| `ECOA-1002.9a1-late-notice` | Tell the applicant the action taken within 30 days of a completed application | [12 CFR 1002.9](https://www.ecfr.gov/current/title-12/chapter-X/part-1002/section-1002.9) |
| `ECOA-1002.9a2-reasons` | A denial gives specific reasons or the right to ask for them within 60 days | 12 CFR 1002.9(a)(2) |
| `ECOA-1002.9b1-notice` | The notice carries the ECOA statement and the federal agency's name and address | 12 CFR 1002.9(b)(1) |
| `ECOA-1002.9b2-vague-reason` | Internal standards, policy or a failed score alone are not sufficient reasons | 12 CFR 1002.9(b)(2) |
| `FCRA-615a-score` | The numerical credit score used is stated | [15 USC 1681m(a)(2)](https://www.law.cornell.edu/uscode/text/15/1681m) |
| `FCRA-615a-cra-contact` | The reporting agency's name, address and telephone number | 15 USC 1681m(a)(3)(A) |
| `FCRA-615a-not-decider` | The agency did not make the decision and cannot give the reasons | 15 USC 1681m(a)(3)(B) |
| `FCRA-615a-rights` | The right to a free report within 60 days, and to dispute it | 15 USC 1681m(a)(4) |
| `TILA-1026.24c-apr` | A rate of finance charge is stated as an "annual percentage rate" | [12 CFR 1026.24](https://www.ecfr.gov/current/title-12/chapter-X/part-1026/section-1026.24)(c) |
| `TILA-1026.24d-triggering` | A triggering term needs the down payment, repayment terms and APR together | 12 CFR 1026.24(d) |
| `TILA-1026.16d1-heloc-triggering` | A home equity advertisement that states a plan term also states the opening fees, the APR and the maximum APR | [12 CFR 1026.16](https://www.ecfr.gov/current/title-12/chapter-X/part-1026/section-1026.16)(d)(1) |
| `TILA-1026.16d3-balloon` | A minimum payment statement says a balloon payment may result, where one can | 12 CFR 1026.16(d)(3) |
| `TILA-1026.16d5-free-money` | A home equity plan is not called free money | 12 CFR 1026.16(d)(5) |
| `TILA-1026.16d6-promo-rate` | An introductory rate comes with its period and the rate that follows | 12 CFR 1026.16(d)(2), (d)(6) |
| `UDAAP-5531-guarantee` | An unconditional approval promise misleads about a material term | [12 USC 5531](https://www.law.cornell.edu/uscode/text/12/5531) |
| `UDAAP-5531-credit-check` | "No credit check" when the decision used a consumer report | 12 USC 5531 |
| `UDAAP-5531-fee` | "No fees" when the product charges an origination fee | 12 USC 5531 |

The eCFR pages were current as of 17 December 2026 when read. A rule is a reading of the regulation by someone who is not a lawyer, and the report says so. The 1026.24 checks cover closed-end loans and skip a home equity line, which is open-end credit under 1026.16.

The named queries also run from the command line, for example `node compliance/query.ts findings.db openBySeverity`, which prints the SQL above its rows.

## Licence renewal watch

`node compliance/licences.ts` reads a register of state licences and license applications and lists what needs doing, most urgent first. The calendar is the NMLS one, read on 22 December 2026 from the [annual renewal overview](https://mortgage.nationwidelicensingsystem.org/knowledge/Products/nmls/pubs/ugCompState/licensing/company/topics/licComp_renew_nmlsAnnualRenewalOverviewForCompanies.html): renewal runs from 1 November to 31 December, and a late request can go in from 1 January to the end of February only where the state agency takes reinstatements. An application with items we owe comes before one to chase, and one with no movement for more than 30 days gets a follow-up. The register is invented sample data, the 30 day limit is my choice, and each real state's checklist decides its own deadlines, fees and whether it reinstates.
## How it was checked

- **A label before a rule.** The corpus is built in `compliance/corpus.ts` from scenarios that plant one violation, two violations or none, and the expected rules are written down by the scenario, never by running a rule. Wording lives in `compliance/text.json`.
- **Planted misses and false alarms.** Five conversations are worded to avoid the patterns (a discouragement, a guarantee, a fee claim, a free money claim and a teaser rate, each twice) and three are clean wording that a rule flags (a competitor's rate, a reassurance about age, and a warning that the line is not free money, each twice). The rules were not tuned to remove them. A test pins that these sixteen are the only conversations where a rule and its label disagree, so a rule change that fixes or breaks one shows up.
- **Pinned numbers.** On the corpus the rules catch 72 of 82 planted violations (88%, 95% CI 79% to 93%) with 6 wrongly flagged (precision 92%, 95% CI 84% to 96%), and 93 of 109 conversations come out with exactly the planted set. The weakest rules are the ones that depend on wording: fee claims, free money claims and teaser rates each catch 2 of 4, approval guarantees 4 of 6, discouragement 8 of 10.
- **Boundaries.** The 30 day rule is tested at 30 and 31, the score check at 612 inside 6120, the agency address check with another address earlier in the notice, and a retest that fails a different element of the same rule than the one the finding was about.
- **Properties.** 200 seeds over the sampler (no repeats, quotas respected, every stratum bounded), and 600 random moves over five findings (status always on the map, the event log always chains, verified only through a retest).
- **Mutants.** `npm run mutants` breaks 46 of these guards one at a time in a temporary copy, and the compliance tests must fail each time.

## What it does not do

- It reads wording. A violation phrased to avoid the patterns passes, and the recall table is the cost.
- The corpus is synthetic. A real programme needs its own labelled sample of real conversations before any rate here means anything.
- Regulation Z's advertising rules apply to advertisements, so an offer cue in an agent turn stands in for that. The home equity checks assume a variable-rate line.
- The notice rules check that each required statement is present. They do not check that the reasons given are true.
- It is an audit aid. A person confirms each finding against the regulation before it counts, and nothing here is legal advice.
