create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select role from public.profiles where id = (select auth.uid())
$$;

alter table public.profiles enable row level security;
alter table public.venues enable row level security;
alter table public.events enable row level security;
alter table public.tickets enable row level security;
alter table public.bookings enable row level security;
alter table public.payments enable row level security;
alter table public.reviews enable row level security;
alter table public.expenses enable row level security;
alter table public.complaints enable row level security;
alter table public.notifications enable row level security;
alter table public.achievements enable row level security;
alter table public.event_join_requests enable row level security;

create policy "Profiles can be read by their owner and admins"
    on public.profiles for select to authenticated
    using (id = (select auth.uid()) or (select public.current_user_role()) = 'administrator');
create policy "Attendees can create their own profile"
    on public.profiles for insert to authenticated
    with check (id = (select auth.uid()) and role = 'attendee');
create policy "Users can update their own profile"
    on public.profiles for update to authenticated
    using (id = (select auth.uid()))
    with check (id = (select auth.uid()) and role = (select public.current_user_role()));
create policy "Admins can manage profiles"
    on public.profiles for all to authenticated
    using ((select public.current_user_role()) = 'administrator')
    with check ((select public.current_user_role()) = 'administrator');

create policy "Active venues are publicly readable"
    on public.venues for select to anon, authenticated
    using (is_active or manager_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Venue managers can create venues"
    on public.venues for insert to authenticated
    with check (manager_id = (select auth.uid())
        and (select public.current_user_role()) = 'venue_manager');
create policy "Venue managers and admins can update venues"
    on public.venues for update to authenticated
    using (manager_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator')
    with check (manager_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Admins can delete venues"
    on public.venues for delete to authenticated
    using ((select public.current_user_role()) = 'administrator');

create policy "Approved events are publicly readable"
    on public.events for select to anon, authenticated
    using (status = 'approved' or organizer_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Organizers can create their own events"
    on public.events for insert to authenticated
    with check (organizer_id = (select auth.uid())
        and (select public.current_user_role()) = 'organizer');
create policy "Organizers and admins can update events"
    on public.events for update to authenticated
    using (organizer_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator')
    with check (organizer_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Organizers and admins can delete events"
    on public.events for delete to authenticated
    using (organizer_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');

create policy "Tickets for approved events are publicly readable"
    on public.tickets for select to anon, authenticated
    using (exists (
        select 1 from public.events e
        where e.id = event_id and (e.status = 'approved'
            or e.organizer_id = (select auth.uid())
            or (select public.current_user_role()) = 'administrator')
    ));
create policy "Event organizers can manage tickets"
    on public.tickets for all to authenticated
    using (exists (
        select 1 from public.events e
        where e.id = event_id and
            (e.organizer_id = (select auth.uid())
                or (select public.current_user_role()) = 'administrator')
    ))
    with check (exists (
        select 1 from public.events e
        where e.id = event_id and
            (e.organizer_id = (select auth.uid())
                or (select public.current_user_role()) = 'administrator')
    ));

create policy "Attendees and event organizers can read bookings"
    on public.bookings for select to authenticated
    using (attendee_id = (select auth.uid())
        or exists (
            select 1 from public.tickets t join public.events e on e.id = t.event_id
            where t.id = ticket_id and e.organizer_id = (select auth.uid())
        )
        or (select public.current_user_role()) = 'administrator');
create policy "Attendees can create their own pending bookings"
    on public.bookings for insert to authenticated
    with check (attendee_id = (select auth.uid()) and status = 'pending'
        and (select public.current_user_role()) = 'attendee');
create policy "Attendees and admins can update bookings"
    on public.bookings for update to authenticated
    using (attendee_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator')
    with check (attendee_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');

create policy "Payment owners and event organizers can read payments"
    on public.payments for select to authenticated
    using (exists (
        select 1 from public.bookings b
        where b.id = booking_id and (
            b.attendee_id = (select auth.uid())
            or exists (
                select 1 from public.tickets t join public.events e on e.id = t.event_id
                where t.id = b.ticket_id and e.organizer_id = (select auth.uid())
            )
        )
    ) or (select public.current_user_role()) = 'administrator');
create policy "Attendees can create payments for their own bookings"
    on public.payments for insert to authenticated
    with check (status = 'pending' and exists (
        select 1 from public.bookings b
        where b.id = booking_id and b.attendee_id = (select auth.uid())
    ));
create policy "Admins can update payments"
    on public.payments for update to authenticated
    using ((select public.current_user_role()) = 'administrator')
    with check ((select public.current_user_role()) = 'administrator');

create policy "Approved event reviews are publicly readable"
    on public.reviews for select to anon, authenticated
    using (exists (
        select 1 from public.events e
        where e.id = event_id and (e.status = 'approved'
            or e.organizer_id = (select auth.uid())
            or (select public.current_user_role()) = 'administrator')
    ));
create policy "Eligible attendees can add event reviews"
    on public.reviews for insert to authenticated
    with check (attendee_id = (select auth.uid())
        and exists (
            select 1 from public.bookings b
            join public.tickets t on t.id = b.ticket_id
            where b.attendee_id = (select auth.uid())
                and b.status = 'confirmed'
                and t.event_id = event_id
        ));
create policy "Review authors and admins can update reviews"
    on public.reviews for update to authenticated
    using (attendee_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator')
    with check (attendee_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Review authors and admins can delete reviews"
    on public.reviews for delete to authenticated
    using (attendee_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');

create policy "Organizers and admins can read expenses"
    on public.expenses for select to authenticated
    using (organizer_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Organizers can manage expenses for their events"
    on public.expenses for all to authenticated
    using (organizer_id = (select auth.uid())
        and (select public.current_user_role()) = 'organizer')
    with check (organizer_id = (select auth.uid())
        and (select public.current_user_role()) = 'organizer'
        and exists (
            select 1 from public.events e
            where e.id = event_id and e.organizer_id = (select auth.uid())
        ));

create policy "Complaint reporters and admins can read complaints"
    on public.complaints for select to authenticated
    using (reporter_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Users can submit complaints"
    on public.complaints for insert to authenticated
    with check (reporter_id = (select auth.uid()) and status = 'open');
create policy "Admins can manage complaints"
    on public.complaints for update to authenticated
    using ((select public.current_user_role()) = 'administrator')
    with check ((select public.current_user_role()) = 'administrator');

create policy "Users can read and update their notifications"
    on public.notifications for select to authenticated
    using (user_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Users can mark their notifications as read"
    on public.notifications for update to authenticated
    using (user_id = (select auth.uid()))
    with check (user_id = (select auth.uid()));
create policy "Admins can create notifications"
    on public.notifications for insert to authenticated
    with check ((select public.current_user_role()) = 'administrator');

create policy "Users can read their achievements"
    on public.achievements for select to authenticated
    using (user_id = (select auth.uid())
        or (select public.current_user_role()) = 'administrator');
create policy "Admins can manage achievements"
    on public.achievements for all to authenticated
    using ((select public.current_user_role()) = 'administrator')
    with check ((select public.current_user_role()) = 'administrator');

create policy "Requesters event organizers and admins can read join requests"
    on public.event_join_requests for select to authenticated
    using (user_id = (select auth.uid())
        or exists (
            select 1 from public.events e
            where e.id = event_id and e.organizer_id = (select auth.uid())
        )
        or (select public.current_user_role()) = 'administrator');
create policy "Attendees can submit join requests"
    on public.event_join_requests for insert to authenticated
    with check (user_id = (select auth.uid()) and status = 'pending'
        and (select public.current_user_role()) = 'attendee');
create policy "Organizers can manage requests for their events"
    on public.event_join_requests for update to authenticated
    using (exists (
        select 1 from public.events e
        where e.id = event_id and e.organizer_id = (select auth.uid())
    ) or (select public.current_user_role()) = 'administrator')
    with check (exists (
        select 1 from public.events e
        where e.id = event_id and e.organizer_id = (select auth.uid())
    ) or (select public.current_user_role()) = 'administrator');
