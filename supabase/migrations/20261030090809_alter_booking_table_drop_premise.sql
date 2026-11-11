alter table bookings
drop column premise,
drop column premise_value,
add column card_token jsonb