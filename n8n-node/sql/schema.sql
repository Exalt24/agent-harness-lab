create table if not exists statements (
    id             bigserial primary key,
    account_last4  char(4)       not null,
    bank_name      text          not null,
    period_start   date          not null,
    period_end     date          not null,
    opening        numeric(14,2) not null,
    closing        numeric(14,2) not null,
    file_name      text          not null,
    loaded_at      timestamptz   not null default now(),
    -- The same statement sent twice loads once.
    unique (account_last4, period_start, period_end)
);

create table if not exists transactions (
    statement_id bigint        not null references statements (id) on delete cascade,
    line_no      int           not null,
    posted_on    date          not null,
    description  text          not null,
    amount       numeric(14,2) not null,
    primary key (statement_id, line_no)
);

create table if not exists review_queue (
    id        bigserial primary key,
    file_name text        not null,
    problems  jsonb       not null,
    queued_at timestamptz not null default now()
);

create table if not exists workflow_errors (
    id        bigserial primary key,
    workflow  text        not null,
    node      text        not null,
    message   text        not null,
    failed_at timestamptz not null default now()
);
