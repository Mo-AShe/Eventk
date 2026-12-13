create extension if not exists btree_gist;
create table profiles(id uuid primary key references auth.users on delete cascade,
 full_name text not null, email text not null, role text not null default 'attendee'
 check(role in('attendee','organizer','venue_manager','admin')), active boolean not null default true,
 created_at timestamptz default now());
create table categories(id bigint generated always as identity primary key, name text unique not null);
create table venues(id bigint generated always as identity primary key, manager_id uuid not null references profiles,
 name text not null, city text not null, address text not null, capacity int not null check(capacity>0),
 facilities text default '', available boolean not null default true, created_at timestamptz default now());
create table events(id bigint generated always as identity primary key, organizer_id uuid not null references profiles,
 venue_id bigint not null references venues, category_id bigint not null references categories,
 title text not null, description text not null, image_url text default '',
 image_data text default '', image_mime text default '',
 starts_at timestamptz not null, ends_at timestamptz not null check(ends_at>starts_at),
 status text not null default 'draft' check(status in('draft','pending','approved','rejected')),
 venue_status text not null default 'pending' check(venue_status in('pending','approved','rejected')),
 created_at timestamptz default now(),
 exclude using gist(venue_id with =, tstzrange(starts_at,ends_at) with &&) where (venue_status='approved'));
create table tickets(id bigint generated always as identity primary key, event_id bigint not null references events on delete cascade,
 name text not null, price numeric(10,2) not null check(price>=0), quantity int not null check(quantity>0),
 sold int not null default 0 check(sold between 0 and quantity));
create table bookings(id bigint generated always as identity primary key, user_id uuid not null references profiles,
 ticket_id bigint not null references tickets, qty int not null check(qty between 1 and 10),
 amount numeric(10,2) not null, status text not null check(status in('confirmed','failed')), created_at timestamptz default now());
create unique index one_booking on bookings(user_id,ticket_id) where status='confirmed';
create table payments(id bigint generated always as identity primary key, booking_id bigint not null unique references bookings,
 amount numeric(10,2) not null, status text not null check(status in('success','failed')), created_at timestamptz default now());
create table digital_tickets(code uuid primary key default gen_random_uuid(), booking_id bigint not null references bookings);
insert into categories(name) values('Music'),('Technology'),('Sports'),('Business'),('Arts'),('Education');

create function new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into profiles(id,email,full_name,role) values(new.id,new.email,
  coalesce(new.raw_user_meta_data->>'full_name',new.email),
  case when new.raw_user_meta_data->>'role' in('organizer','venue_manager')
   then new.raw_user_meta_data->>'role' else 'attendee' end);
 return new;
end $$;
create trigger on_signup after insert on auth.users for each row execute function new_user();

create function check_capacity() returns trigger language plpgsql set search_path=public as $$
declare cap int; total int;
begin
 select v.capacity into cap from events e join venues v on v.id=e.venue_id where e.id=new.event_id for update of e;
 select coalesce(sum(quantity),0) into total from tickets where event_id=new.event_id and id is distinct from new.id;
 if total+new.quantity>cap then raise exception 'Tickets exceed venue capacity'; end if;
 return new;
end $$;
create trigger capacity before insert or update of quantity on tickets for each row execute function check_capacity();

-- Atomic booking: the row lock prevents overselling.
create function book_ticket(p_user uuid,p_ticket bigint,p_qty int,p_success boolean) returns bigint
language plpgsql security definer set search_path=public as $$
declare t tickets; b bigint;
begin
 select * into t from tickets where id=p_ticket for update;
if not found or not exists(select 1 from events where id=t.event_id
 and status='approved' and venue_status='approved' and starts_at>now())
  then raise exception 'This event is not open for booking'; end if;
 if p_qty<1 or p_qty>10 then raise exception 'Choose 1 to 10 tickets'; end if;
 if t.sold+p_qty>t.quantity then raise exception 'Not enough tickets left'; end if;
 if exists(select 1 from bookings where user_id=p_user and ticket_id=p_ticket and status='confirmed')
  then raise exception 'You already booked this ticket type'; end if;
 insert into bookings(user_id,ticket_id,qty,amount,status) values(p_user,p_ticket,p_qty,t.price*p_qty,
  case when p_success then 'confirmed' else 'failed' end) returning id into b;
 insert into payments(booking_id,amount,status) values(b,t.price*p_qty,case when p_success then 'success' else 'failed' end);
 if p_success then
  update tickets set sold=sold+p_qty where id=p_ticket;
  insert into digital_tickets(booking_id) select b from generate_series(1,p_qty);
 end if;
 return b;
end $$;
revoke execute on function book_ticket(uuid,bigint,int,boolean) from public,anon,authenticated;
grant execute on function book_ticket(uuid,bigint,int,boolean) to service_role;

-- RLS: browsers get read access only to what is theirs or public; writes go through the API.
alter table profiles enable row level security;
alter table categories enable row level security;
alter table venues enable row level security;
alter table events enable row level security;
alter table tickets enable row level security;
alter table bookings enable row level security;
alter table payments enable row level security;
alter table digital_tickets enable row level security;
create policy own on profiles for select using(id=auth.uid());
create policy public_read on categories for select using(true);
create policy public_read on venues for select using(true);
create policy public_read on events for select using(status='approved' or organizer_id=auth.uid());
create policy public_read on tickets for select using(exists(select 1 from events e where e.id=event_id));
create policy own on bookings for select using(user_id=auth.uid());
create policy own on payments for select using(exists(select 1 from bookings b where b.id=booking_id));
create policy own on digital_tickets for select using(exists(select 1 from bookings b where b.id=booking_id));
