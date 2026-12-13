alter table events add column budget numeric(10,2) not null default 0 check(budget>=0);
alter table events add column if not exists image_data text default '';
alter table events add column if not exists image_mime text default '';
create table reviews(id bigint generated always as identity primary key, user_id uuid not null references profiles, event_id bigint not null references events on delete cascade,
 rating int not null check(rating between 1 and 5), comment text not null default '', created_at timestamptz default now(), unique(user_id,event_id));
create table notifications(id bigint generated always as identity primary key, user_id uuid not null references profiles on delete cascade,
 message text not null, read boolean not null default false, created_at timestamptz default now());
create table complaints(id bigint generated always as identity primary key, user_id uuid not null references profiles, subject text not null, message text not null,
 status text not null default 'open' check(status in('open','resolved')), response text not null default '', created_at timestamptz default now());
alter table events add column if not exists rejection_reason text;
alter table complaints add column if not exists event_id bigint references events(id) on delete set null;
create index if not exists complaints_event_id_idx on complaints(event_id);
create table expenses(id bigint generated always as identity primary key, event_id bigint not null references events on delete cascade,
 label text not null, amount numeric(10,2) not null check(amount>0), created_at timestamptz default now());
alter table reviews enable row level security;
alter table notifications enable row level security;
alter table complaints enable row level security;
alter table expenses enable row level security;
grant select,insert,update,delete on reviews,notifications,complaints,expenses to service_role;
grant usage,select on all sequences in schema public to service_role;

create function notify_event() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='pending' and old.status<>'pending' then
  insert into notifications(user_id,message) select manager_id,'New venue request: '||new.title from venues where id=new.venue_id;
 end if;
 if new.venue_status<>old.venue_status and new.venue_status<>'pending' then
  insert into notifications(user_id,message) values(new.organizer_id,'Venue '||new.venue_status||': '||new.title);
 end if;
 if new.status<>old.status and new.status in('approved','rejected') then
  insert into notifications(user_id,message) values(new.organizer_id,'Event '||new.status||': '||new.title);
 end if;
 return new;
end $$;
create trigger event_notice after update on events for each row execute function notify_event();
create function notify_booking() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='confirmed' then
  insert into notifications(user_id,message)
   select u,'Booking confirmed: '||e.title from tickets t join events e on e.id=t.event_id, unnest(array[new.user_id,e.organizer_id]) u where t.id=new.ticket_id;
 end if;
 return new;
end $$;
create trigger booking_notice after insert on bookings for each row execute function notify_booking();

-- Keep booking available only while the event is approved and its start is in the future.
create or replace function book_ticket(p_user uuid,p_ticket bigint,p_qty int,p_success boolean) returns bigint
language plpgsql security definer set search_path=public as $$
declare t tickets; b bigint;
begin
 select * into t from tickets where id=p_ticket for update;
 if not found or not exists(
  select 1 from events
  where id=t.event_id
    and status='approved'
    and venue_status='approved'
    and starts_at>now()
 ) then raise exception 'This event is not open for booking'; end if;
 if p_qty<1 or p_qty>10 then raise exception 'Choose 1 to 10 tickets'; end if;
 if t.sold+p_qty>t.quantity then raise exception 'Not enough tickets left'; end if;
 if exists(select 1 from bookings where user_id=p_user and ticket_id=p_ticket and status='confirmed')
  then raise exception 'You already booked this ticket type'; end if;
 insert into bookings(user_id,ticket_id,qty,amount,status)
 values(p_user,p_ticket,p_qty,t.price*p_qty,
  case when p_success then 'confirmed' else 'failed' end)
 returning id into b;
 insert into payments(booking_id,amount,status)
 values(b,t.price*p_qty,case when p_success then 'success' else 'failed' end);
 if p_success then
  update tickets set sold=sold+p_qty where id=p_ticket;
  insert into digital_tickets(booking_id)
  select b from generate_series(1,p_qty);
 end if;
 return b;
end $$;
revoke execute on function book_ticket(uuid,bigint,int,boolean) from public,anon,authenticated;
grant execute on function book_ticket(uuid,bigint,int,boolean) to service_role;
