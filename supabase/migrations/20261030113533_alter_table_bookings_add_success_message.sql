alter table bookings
add column success_msg jsonb default null,
add column pre_auth boolean default false;