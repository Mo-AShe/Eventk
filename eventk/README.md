# Eventk (core version)
Needs Python 3.10+ and a Supabase project.

## Setup
1. In Supabase, run `database/schema.sql` once in the SQL Editor (new project).
2. For testing, turn off "Confirm email" under Authentication > Providers > Email.
3. Copy `.env.example` to `.env` and fill in the URL, anon key and service role key. Never commit `.env`.
4. `python -m venv .venv`, activate it, then `pip install -r requirements.txt`
5. `uvicorn app.main:app --reload` and open http://localhost:8000 (FastAPI also serves the frontend).

## Demo accounts
Register `demo.attendee@...`, `demo.organizer@...`, `demo.venue@...` and `demo.admin@...` with the matching role
(register the admin as attendee), then run:
`update profiles set role='admin' where email='YOUR_DEMO_ADMIN_EMAIL';`

## Test the workflow
1. Venue manager adds a venue.
2. Organizer creates an event, adds tickets, submits it.
3. Venue manager approves, then admin approves.
4. Attendee books with Failure (no ticket), then Success (ticket codes appear).
5. Check overselling, a second booking of the same type, and organizer sales and attendees.

## Not built yet
Reviews, notifications, expenses and budgets, complaints, charts, maps, profile editing, image upload
(image links only), automated tests. Responsive layout and live Supabase workflows are untested.
