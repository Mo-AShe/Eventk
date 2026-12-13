create extension if not exists pgcrypto;

create table public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    full_name text not null default '',
    role text not null default 'attendee'
        check (role in ('attendee', 'organizer', 'venue_manager', 'administrator')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.venues (
    id uuid primary key default gen_random_uuid(),
    manager_id uuid not null references public.profiles (id) on delete restrict,
    name text not null,
    description text not null default '',
    address text not null,
    city text not null,
    capacity integer not null check (capacity > 0),
    is_active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.events (
    id uuid primary key default gen_random_uuid(),
    organizer_id uuid not null references public.profiles (id) on delete restrict,
    venue_id uuid references public.venues (id) on delete set null,
    title text not null,
    description text not null default '',
    category text not null,
    location text not null,
    image_url text,
    image_data text,
    image_mime text,
    starts_at timestamptz not null,
    ends_at timestamptz not null,
    status text not null default 'draft'
        check (status in ('draft', 'submitted', 'approved', 'rejected', 'cancelled')),
    rejection_reason text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint events_valid_dates check (ends_at > starts_at)
);

create table public.tickets (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references public.events (id) on delete cascade,
    name text not null,
    description text not null default '',
    price numeric(10, 2) not null check (price >= 0),
    quantity_total integer not null check (quantity_total >= 0),
    quantity_sold integer not null default 0 check (quantity_sold >= 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint tickets_sold_within_total check (quantity_sold <= quantity_total)
);

create table public.bookings (
    id uuid primary key default gen_random_uuid(),
    attendee_id uuid not null references public.profiles (id) on delete restrict,
    ticket_id uuid not null references public.tickets (id) on delete restrict,
    quantity integer not null check (quantity > 0),
    status text not null default 'pending'
        check (status in ('pending', 'confirmed', 'cancelled')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.payments (
    id uuid primary key default gen_random_uuid(),
    booking_id uuid not null references public.bookings (id) on delete restrict,
    amount numeric(10, 2) not null check (amount >= 0),
    method text not null,
    status text not null default 'pending'
        check (status in ('pending', 'succeeded', 'failed')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.reviews (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references public.events (id) on delete cascade,
    attendee_id uuid not null references public.profiles (id) on delete restrict,
    rating integer not null check (rating between 1 and 5),
    comment text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint reviews_one_per_attendee unique (event_id, attendee_id)
);

create table public.expenses (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references public.events (id) on delete cascade,
    organizer_id uuid not null references public.profiles (id) on delete restrict,
    description text not null,
    amount numeric(10, 2) not null check (amount >= 0),
    incurred_at date not null default current_date,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.complaints (
    id uuid primary key default gen_random_uuid(),
    reporter_id uuid not null references public.profiles (id) on delete restrict,
    event_id uuid references public.events (id) on delete set null,
    subject text not null,
    description text not null,
    status text not null default 'open'
        check (status in ('open', 'in_review', 'resolved', 'dismissed')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    title text not null,
    message text not null,
    read_at timestamptz,
    created_at timestamptz not null default now()
);

create table public.achievements (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles (id) on delete cascade,
    name text not null,
    description text not null default '',
    points integer not null default 0 check (points >= 0),
    earned_at timestamptz not null default now(),
    constraint achievements_one_per_user unique (user_id, name)
);

create table public.event_join_requests (
    id uuid primary key default gen_random_uuid(),
    event_id uuid not null references public.events (id) on delete cascade,
    user_id uuid not null references public.profiles (id) on delete cascade,
    message text not null default '',
    status text not null default 'pending'
        check (status in ('pending', 'approved', 'rejected')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint event_join_requests_one_per_user unique (event_id, user_id)
);

create index venues_manager_id_idx on public.venues (manager_id);
create index events_organizer_id_idx on public.events (organizer_id);
create index events_venue_id_idx on public.events (venue_id);
create index events_public_search_idx on public.events (status, category, location, starts_at);
create index tickets_event_id_idx on public.tickets (event_id);
create index bookings_attendee_id_idx on public.bookings (attendee_id);
create index bookings_ticket_id_idx on public.bookings (ticket_id);
create index payments_booking_id_idx on public.payments (booking_id);
create index reviews_event_id_idx on public.reviews (event_id);
create index expenses_event_id_idx on public.expenses (event_id);
create index complaints_reporter_id_idx on public.complaints (reporter_id);
create index notifications_user_unread_idx on public.notifications (user_id, read_at);
create index achievements_user_id_idx on public.achievements (user_id);
create index event_join_requests_event_status_idx
    on public.event_join_requests (event_id, status);
