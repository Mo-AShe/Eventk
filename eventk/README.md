# Eventk (core version)
Needs Python 3.10+ and a Supabase project.

## Setup
1. In Supabase, run `database/schema.sql`, then `database/update.sql`, then
   `database/fix_stopped_events.sql`, once in the SQL Editor (new project).
   An existing project only needs `fix_stopped_events.sql`.
2. Copy `.env.example` to `.env` and fill in the URL, anon key and service role key. Never commit `.env`.
3. `python -m venv .venv`, activate it, then `pip install -r requirements.txt`
4. `uvicorn app.main:app --reload` and open http://localhost:8000 (FastAPI also serves the frontend).

## Demo accounts
Register `demo.attendee@...`, `demo.organizer@...`, `demo.venue@...` and `demo.admin@...` with the matching role
(register the admin as attendee), then run:
`update profiles set role='admin' where email='YOUR_DEMO_ADMIN_EMAIL';`

## Test the workflow
1. Venue manager adds a venue.
2. Organizer creates an event, adds tickets, submits it.
3. Venue manager approves, which publishes the event. An admin can stop it later.
4. Attendee books (payment is simulated and always succeeds; ticket codes appear).
5. Check overselling, a second booking of the same type, and organizer sales and attendees.

## Administrator dashboard
Log in with an administrator profile to access the protected dashboard and its
user, event, booking, simulated payment, venue, complaint, and analytics pages.
Register the demo administrator as an attendee first, then promote that profile
using the SQL shown above. Admin API routes verify the authenticated profile's
role on the server; the Supabase service-role key belongs only in the backend
environment and must never be exposed to the browser.

The dashboard derives its totals and trends from Supabase records. Payments
remain simulated. Registration confirms new accounts and signs them in
immediately, so no email provider or confirmation email setup is needed for
this university demo. This does not verify email ownership and is not suitable
for a public production deployment. The current schema does not retain event
status history or a separate venue approval state; venue approval remains part
of the existing venue-request workflow.
