alter table profiles
add column preferences jsonb default '{}'::jsonb not null