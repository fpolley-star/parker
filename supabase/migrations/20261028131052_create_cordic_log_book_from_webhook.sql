create table cordic_status_log (
    id bigint generated always as identity primary key,
    received_at timestamptz not null default now(),
    notify_type int,
    job_id bigint,
    payload jsonb not null
);

alter table cordic_status_log enable row level security
