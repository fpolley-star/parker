alter table contacts
  add column avatar_color text not null
  default ((array['sand','sage','slate','rose','ocean','plum','amber','moss'])[floor(random() * 8)::int + 1]);