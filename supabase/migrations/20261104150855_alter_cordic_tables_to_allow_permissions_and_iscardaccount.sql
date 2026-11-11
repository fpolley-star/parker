alter table cordic_logins
add column permissions jsonb;

alter table cordic_accounts
add column is_card_account boolean default false;