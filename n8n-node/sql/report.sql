-- One row per account and month, with the questions a fraud or operations team asks first:
-- does the running balance ever go negative, was a charge billed twice, and which debits are unusual.
with lines as (
    select s.account_last4,
           s.id as statement_id,
           t.line_no,
           t.posted_on,
           t.description,
           t.amount,
           s.opening + sum(t.amount) over (partition by s.id order by t.line_no) as running_balance,
           lag(t.posted_on) over (
               partition by s.account_last4, t.description, t.amount order by t.posted_on, t.line_no
           ) as previous_same_charge
    from statements s
    join transactions t on t.statement_id = s.id
),
typical as (
    select account_last4,
           percentile_cont(0.5) within group (order by -amount) as median_debit
    from lines
    where amount < 0
    group by account_last4
),
flagged as (
    select l.*,
           l.amount < 0 and l.posted_on - l.previous_same_charge <= 3 as repeat_charge,
           l.amount < 0 and -l.amount > 3 * typical.median_debit as large_debit
    from lines l
    join typical using (account_last4)
)
select account_last4,
       date_trunc('month', posted_on)::date as month,
       count(*) as lines,
       sum(amount) filter (where amount > 0) as money_in,
       -sum(amount) filter (where amount < 0) as money_out,
       min(running_balance) as lowest_balance,
       count(*) filter (where repeat_charge) as repeat_charges,
       count(*) filter (where large_debit) as large_debits
from flagged
group by account_last4, date_trunc('month', posted_on)
order by account_last4, month;
