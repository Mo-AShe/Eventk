import os
import base64
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from dotenv import load_dotenv
from fastapi import FastAPI, Depends, Header, HTTPException, Request, UploadFile, File
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from postgrest.exceptions import APIError
from supabase import create_client

load_dotenv()
URL = os.environ["SUPABASE_URL"]
db = create_client(URL, os.environ["SUPABASE_SERVICE_ROLE_KEY"])
app = FastAPI(title="Eventk")
# Every event column except image_data, which is large and served by the photo route.
EVENT_COLUMNS = ("id,organizer_id,venue_id,category_id,title,description,image_url,image_mime,"
                 "starts_at,ends_at,status,venue_status,created_at,budget,rejection_reason")
EVENT = EVENT_COLUMNS + ", categories(name), venues(name,city,address,capacity), tickets(*)"

def auth_client():  # a fresh client, so one user's session never leaks to another
    return create_client(URL, os.environ["SUPABASE_ANON_KEY"])

@app.exception_handler(APIError)
def db_error(request: Request, e: APIError):
    known = {"23505": "That record already exists", "23P01": "The venue is already booked at that time"}
    msg = known.get(e.code) or (e.message if e.code == "P0001" else "The database rejected the request")
    return JSONResponse({"detail": msg}, 400)

def current_user(authorization: str = Header("")):
    try:
        uid = db.auth.get_user(authorization.removeprefix("Bearer ")).user.id
    except Exception:
        raise HTTPException(401, "Please log in again")
    p = db.table("profiles").select("*").eq("id", uid).single().execute().data
    if p["role"] == "administrator":
        db.table("profiles").update({"role": "admin"}).eq("id", uid).execute()
        p["role"] = "admin"
    if not p["active"]:
        raise HTTPException(403, "This account is disabled")
    return p

def role(name):
    def check(u=Depends(current_user)):
        if u["role"] != name:
            raise HTTPException(403, "You do not have permission")
        return u
    return check

def owned(table, id, column, user):
    rows = db.table(table).select("*").eq("id", id).eq(column, user["id"]).execute().data
    if not rows:
        raise HTTPException(404, "Not found")
    return rows[0]

class Login(BaseModel):
    email: str
    password: str = Field(min_length=8)
class Register(Login):
    full_name: str = Field(min_length=2)
    role: str = Field("attendee", pattern="^(attendee|organizer|venue_manager)$")
class Venue(BaseModel):
    name: str = Field(min_length=2)
    city: str = Field(min_length=2)
    address: str = Field(min_length=3)
    capacity: int = Field(gt=0)
    facilities: str = ""
    available: bool = True
class Ticket(BaseModel):
    name: str = Field(min_length=2)
    price: float = Field(ge=0)
    quantity: int = Field(gt=0)
class Event(BaseModel):
    title: str = Field(min_length=3)
    description: str = Field(min_length=10)
    venue_id: int
    category_id: int
    starts_at: datetime
    ends_at: datetime
    image_url: str = Field("", pattern="^(https://.*)?$")
    tickets: list[Ticket] = Field(default_factory=list)
class Booking(BaseModel):
    ticket_id: int
    qty: int = Field(ge=1, le=10)
    card_number: str = Field(pattern=r"^[0-9 ]{12,23}$")

@app.post("/api/register")
def register(d: Register):
    try:
        db.auth.admin.create_user({
            "email": d.email,
            "password": d.password,
            "email_confirm": True,
            "user_metadata": {"full_name": d.full_name, "role": d.role}
        })
    except Exception as e:
        raise HTTPException(400, str(e)) from e
    try:
        session = auth_client().auth.sign_in_with_password({
            "email": d.email,
            "password": d.password
        }).session
    except Exception as e:
        raise HTTPException(
            502,
            "Account created, but automatic sign-in failed. Please log in with the password you set."
        ) from e
    if not session:
        raise HTTPException(
            502,
            "Account created, but automatic sign-in failed. Please log in with the password you set."
        )
    return {"token": session.access_token}

@app.post("/api/login")
def login(d: Login):
    try:
        r = auth_client().auth.sign_in_with_password(d.model_dump())
    except Exception:
        raise HTTPException(401, "Wrong email or password, or email not confirmed")
    return {"token": r.session.access_token}

@app.get("/api/me")
def me(u=Depends(current_user)):
    return u

@app.get("/api/options")
def options():
    return {"categories": db.table("categories").select("*").execute().data,
            "venues": db.table("venues").select("*").eq("available", True).execute().data}

@app.get("/api/events")
def events(q: str = "", city: str = "", category: str = "", date: str = "", max_price: float | None = None, tz_offset: int = 0, past: bool = False):
    rows = db.table("events").select(EVENT + (", reviews(rating)" if past else "")).eq("status", "approved").eq("venue_status", "approved").order("starts_at", desc=past).execute().data
    visible = []
    for event in rows:
        status = event.get("status")
        venue_status = event.get("venue_status", "approved")
        if status not in ("approved", "submitted") and not (status == "pending" and venue_status == "approved"):
            continue
        start = event.get("starts_at") or ""
        try:
            start_at = datetime.fromisoformat(start.replace("Z", "+00:00"))
            if start_at.tzinfo is None:
                start_at = start_at.replace(tzinfo=timezone.utc)
        except (TypeError, ValueError):
            continue
        if past:
            if datetime.fromisoformat(event["ends_at"].replace("Z", "+00:00")) > datetime.now(timezone.utc):
                continue
        elif start_at <= datetime.now(timezone.utc):
            continue
        venue = event.get("venues") or {}
        tickets = event.get("tickets") or []
        searchable = (event.get("title") or "") + " " + (event.get("description") or "")
        if q.lower() not in searchable.lower():
            continue
        if city.lower() not in str(venue.get("city") or "").lower():
            continue
        if category and str(event.get("category_id")) != category:
            continue
        # tz_offset is JavaScript's getTimezoneOffset(): minutes from local time to UTC
        local_date = (start_at.astimezone(timezone.utc) - timedelta(minutes=max(-840, min(tz_offset, 840)))).date()
        if date and local_date.isoformat() != date:
            continue
        if max_price is not None and not any(float(ticket.get("price", 0)) <= max_price for ticket in tickets):
            continue
        visible.append(event)
    return visible

@app.post("/api/bookings")
def book(d: Booking, u=Depends(role("attendee"))):
    ticket = db.table("tickets").select("event_id").eq("id", d.ticket_id).execute().data
    if not ticket:
        raise HTTPException(404, "Ticket type not found")
    event = db.table("events").select("status,venue_status,starts_at").eq("id", ticket[0]["event_id"]).execute().data
    if not event:
        raise HTTPException(404, "Event not found")
    current = event[0]
    if current["status"] != "approved" or current["venue_status"] != "approved":
        raise HTTPException(400, "This event is not open for booking until venue approval")
    starts_at = datetime.fromisoformat(current["starts_at"].replace("Z", "+00:00"))
    if starts_at.tzinfo is None:
        starts_at = starts_at.replace(tzinfo=timezone.utc)
    if starts_at <= datetime.now(timezone.utc):
        raise HTTPException(400, "This event is no longer open for booking")
    db.rpc("book_ticket", {"p_user": u["id"], "p_ticket": d.ticket_id, "p_qty": d.qty, "p_success": True}).execute()
    return {"ok": True}

@app.get("/api/bookings")
def my_bookings(u=Depends(role("attendee"))):
    return db.table("bookings").select("*, digital_tickets(code), tickets(name, events(title,starts_at,venues(name,city)))")\
        .eq("user_id", u["id"]).order("created_at", desc=True).execute().data

@app.get("/api/organizer/events")
def organizer_events(u=Depends(role("organizer"))):
    rows = db.table("events").select(EVENT_COLUMNS + ", venues(name), tickets(*, bookings(amount,status))")\
        .eq("organizer_id", u["id"]).order("starts_at").execute().data
    for e in rows:
        e["sold"] = sum(t["sold"] for t in e["tickets"])
        e["revenue"] = sum(b["amount"] for t in e["tickets"] for b in t["bookings"] if b["status"] == "confirmed")
    return rows

def event_values(d: Event):
    if d.ends_at <= d.starts_at or d.starts_at.timestamp() <= datetime.now().timestamp():
        raise HTTPException(400, "Start must be in the future and end after start")
    return d.model_dump(mode="json")

@app.post("/api/organizer/events")
def create_event(d: Event, u=Depends(role("organizer"))):
    if not d.tickets:
        raise HTTPException(400, "Add at least one ticket type")
    venue = db.table("venues").select("capacity,available").eq("id", d.venue_id).single().execute().data
    if not venue or not venue["available"]:
        raise HTTPException(400, "The selected venue is unavailable")
    if sum(ticket.quantity for ticket in d.tickets) > venue["capacity"]:
        raise HTTPException(400, "Tickets exceed the selected venue's capacity")
    values = event_values(d)
    values.pop("tickets", None)
    created = db.table("events").insert({
        **values,
        "organizer_id": u["id"],
        "status": "pending",
        "venue_status": "pending"
    }).select("id").execute().data
    if not created:
        raise HTTPException(400, "The event could not be published")
    event_id = created[0]["id"]
    try:
        db.table("tickets").insert([
            {**ticket.model_dump(), "event_id": event_id}
            for ticket in d.tickets
        ]).execute()
    except Exception:
        db.table("events").delete().eq("id", event_id).execute()
        raise
    return {"ok": True, "id": event_id, "published": False, "status": "pending"}

def image_type(data: bytes):
    """Identify an image by its content; the client's Content-Type can't be trusted."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None

@app.post("/api/organizer/events/{id}/photo")
async def upload_event_photo(id: int, photo: UploadFile = File(...), u=Depends(role("organizer"))):
    owned("events", id, "organizer_id", u)
    if not photo.filename:
        raise HTTPException(400, "Please choose a photo file")
    data = await photo.read()
    if not data:
        raise HTTPException(400, "The photo is empty")
    if len(data) > 4 * 1024 * 1024:
        raise HTTPException(400, "The photo must be 4 MB or smaller")
    mime = image_type(data)
    if not mime:
        raise HTTPException(400, "Only JPEG, PNG or WebP photos can be uploaded")
    try:
        updated = db.table("events").update({
            "image_data": base64.b64encode(data).decode("ascii"),
            "image_mime": mime
        }).eq("id", id).execute().data
    except APIError as e:
        raise HTTPException(400, f"The photo could not be saved to the database: {e.message}") from e
    if not updated:
        raise HTTPException(400, "The event photo could not be saved")
    return {"ok": True}

@app.get("/api/events/{id}/photo")
def event_photo(id: int):
    rows = db.table("events").select("image_data,image_mime").eq("id", id).execute().data
    if not rows or not rows[0].get("image_data"):
        raise HTTPException(404, "Photo not found")
    try:
        data = base64.b64decode(rows[0]["image_data"])
    except Exception:
        raise HTTPException(404, "Photo not found")
    mime = image_type(data)  # also blocks unsafe files stored before this check existed
    if not mime:
        raise HTTPException(404, "Photo not found")
    return Response(content=data, media_type=mime, headers={"X-Content-Type-Options": "nosniff"})

def require_available(venue_id):
    rows = db.table("venues").select("available").eq("id", venue_id).execute().data
    if not rows or not rows[0]["available"]:
        raise HTTPException(400, "The selected venue is unavailable")

def editable(id, u):
    e = owned("events", id, "organizer_id", u)
    if e["status"] not in ("draft", "rejected"):
        raise HTTPException(400, "Only draft or rejected events can be changed")
    return e

@app.put("/api/organizer/events/{id}")
def edit_event(id: int, d: Event, u=Depends(role("organizer"))):
    e = editable(id, u)
    values = event_values(d)
    values.pop("tickets", None)  # tickets live in their own table
    require_available(d.venue_id)
    if d.venue_id != e["venue_id"]:
        sold = db.table("tickets").select("quantity").eq("event_id", id).execute().data
        venue = db.table("venues").select("capacity").eq("id", d.venue_id).single().execute().data
        if sum(t["quantity"] for t in sold) > venue["capacity"]:
            raise HTTPException(400, "Tickets exceed the new venue's capacity")
    db.table("events").update({**values, "status": "draft", "venue_status": "pending"}).eq("id", id).execute()
    return {"ok": True}

@app.post("/api/organizer/events/{id}/tickets")
def add_ticket(id: int, d: Ticket, u=Depends(role("organizer"))):
    editable(id, u)
    db.table("tickets").insert({**d.model_dump(), "event_id": id}).execute()
    return {"ok": True}

@app.post("/api/organizer/events/{id}/submit")
def submit(id: int, u=Depends(role("organizer"))):
    e = editable(id, u)
    require_available(e["venue_id"])
    if not db.table("tickets").select("id").eq("event_id", id).execute().data:
        raise HTTPException(400, "Add a ticket type first")
    db.table("events").update({"status": "pending", "venue_status": "pending"}).eq("id", id).execute()
    return {"ok": True}

@app.get("/api/organizer/events/{id}/attendees")
def attendees(id: int, u=Depends(role("organizer"))):
    owned("events", id, "organizer_id", u)
    return db.table("bookings").select("qty,amount,profiles(full_name,email),tickets!inner(name,event_id)")\
        .eq("tickets.event_id", id).eq("status", "confirmed").execute().data

@app.get("/api/manager")
def manager(u=Depends(role("venue_manager"))):
    return {"venues": db.table("venues").select("*").eq("manager_id", u["id"]).execute().data,
        "requests": db.table("events").select(EVENT_COLUMNS + ", venues!inner(name,manager_id)")
            .eq("venues.manager_id", u["id"]).neq("status", "draft").order("starts_at").execute().data}

@app.post("/api/manager/venues")
def add_venue(d: Venue, u=Depends(role("venue_manager"))):
    db.table("venues").insert({**d.model_dump(), "manager_id": u["id"]}).execute()
    return {"ok": True}

@app.put("/api/manager/venues/{id}")
def edit_venue(id: int, d: Venue, u=Depends(role("venue_manager"))):
    old = owned("venues", id, "manager_id", u)
    if d.capacity < old["capacity"]:
        rows = db.table("events").select("tickets(quantity)").eq("venue_id", id).execute().data
        if any(sum(t["quantity"] for t in e["tickets"]) > d.capacity for e in rows):
            raise HTTPException(400, "An event already has more tickets than that capacity")
    db.table("venues").update(d.model_dump()).eq("id", id).execute()
    return {"ok": True}

@app.post("/api/manager/events/{id}/{decision}")
def venue_decision(id: int, decision: str, u=Depends(role("venue_manager"))):
    rows = db.table("events").select("status,venue_status,venues(manager_id)").eq("id", id).execute().data
    if not rows or rows[0]["venues"]["manager_id"] != u["id"]:
        raise HTTPException(404, "Not found")
    if rows[0]["status"] != "pending" or rows[0]["venue_status"] != "pending" or decision not in ("approved", "rejected"):
        raise HTTPException(400, "This request cannot be changed")
    values = {"venue_status": decision}
    if decision == "approved":
        values["status"] = "approved"
    else:
        values["status"] = "rejected"
    db.table("events").update(values).eq("id", id).execute()
    return {"ok": True}

@app.get("/api/admin")
def admin(u=Depends(role("admin"))):
    users = db.table("profiles").select("*").order("created_at").execute().data
    evs = db.table("events").select(
        EVENT_COLUMNS + ", venues(name,city), categories(name), profiles(full_name,email)"
    ).neq("status", "draft").execute().data
    paid = db.table("payments").select("amount").eq("status", "success").execute().data
    return {"users": users, "events": evs, "stats": {"Users": len(users),
        "Published events": sum(e["status"] == "approved" for e in evs),
        "Paid bookings": len(paid), "Virtual revenue": round(sum(p["amount"] for p in paid), 2)}}

@app.get("/api/admin/users")
def admin_users(u=Depends(role("admin"))):
    users = db.table("profiles").select(
        "id,full_name,email,role,active,created_at"
    ).order("created_at", desc=True).execute().data
    events = db.table("events").select(
        "organizer_id,title,status,created_at"
    ).neq("status", "draft").execute().data
    bookings = db.table("bookings").select(
        "user_id,status,created_at,tickets(events(title))"
    ).order("created_at", desc=True).execute().data
    venues = db.table("venues").select(
        "manager_id,name,created_at"
    ).execute().data
    complaints = db.table("complaints").select(
        "user_id,subject,status,created_at"
    ).execute().data

    activity = {}
    for event in events:
        activity.setdefault(event["organizer_id"], []).append({
            "created_at": event["created_at"],
            "detail": f'Organized {event["title"]} · {event["status"]}'
        })
    for booking in bookings:
        event = (booking.get("tickets") or {}).get("events") or {}
        activity.setdefault(booking["user_id"], []).append({
            "created_at": booking["created_at"],
            "detail": f'Booked {event.get("title", "an event")} · {booking["status"]}'
        })
    for venue in venues:
        activity.setdefault(venue["manager_id"], []).append({
            "created_at": venue["created_at"],
            "detail": f'Registered venue {venue["name"]}'
        })
    for complaint in complaints:
        activity.setdefault(complaint["user_id"], []).append({
            "created_at": complaint["created_at"],
            "detail": f'Submitted complaint {complaint["subject"]} · {complaint["status"]}'
        })
    for user in users:
        recent = sorted(
            activity.get(user["id"], []),
            key=lambda item: item["created_at"] or "",
            reverse=True
        )
        user["activity"] = recent[:5]
    return users

@app.get("/api/admin/events")
def admin_events(u=Depends(role("admin"))):
    return db.table("events").select(
        EVENT + ", profiles(full_name,email)"
    ).neq("status", "draft").order("created_at", desc=True).execute().data

@app.get("/api/admin/overview")
def admin_overview(u=Depends(role("admin"))):
    users = db.table("profiles").select("id,full_name,role,created_at").execute().data
    for profile in users:
        if profile["role"] == "administrator":
            profile["role"] = "admin"
    events = db.table("events").select("id,title,status,created_at,organizer_id,category_id,categories(name)").execute().data
    bookings = db.table("bookings").select(
        "id,qty,amount,status,created_at,tickets(name,event_id,events(title)),profiles(full_name)"
    ).order("created_at", desc=True).execute().data
    payments = db.table("payments").select("amount,status,created_at").execute().data
    complaints = db.table("complaints").select("subject,status,created_at").execute().data

    def by_month(rows, amount=False):
        totals = Counter()
        for row in rows:
            created_at = row.get("created_at")
            if created_at:
                totals[created_at[:7]] += float(row.get("amount", 0)) if amount else 1
        return [[month, round(value, 2) if amount else value] for month, value in sorted(totals.items())]

    event_counts = Counter(e["status"] for e in events)
    user_counts = Counter(user["role"] for user in users)
    categories = Counter((e.get("categories") or {}).get("name") or "Uncategorized" for e in events)
    popularity = Counter()
    organizer_events = Counter()
    event_names = {e["id"]: e["title"] for e in events}
    organizer_names = {user["id"]: user["full_name"] for user in users}
    for event in events:
        organizer_events[event["organizer_id"]] += 1
    tickets = db.table("tickets").select("event_id,sold").execute().data
    for ticket in tickets:
        popularity[ticket["event_id"]] += ticket["sold"]

    activity = []
    activity.extend({
        "created_at": user["created_at"],
        "type": "User registered",
        "detail": f'{user["full_name"]} · {user["role"]}'
    } for user in users)
    activity.extend({
        "created_at": event["created_at"],
        "type": "Event submitted",
        "detail": f'{event["title"]} · {event["status"]}'
    } for event in events if event["status"] != "draft")
    activity.extend({
        "created_at": booking["created_at"],
        "type": "Booking created",
        "detail": f'{(booking.get("tickets") or {}).get("events", {}).get("title", "Event")} · {booking["status"]}'
    } for booking in bookings)
    activity.extend({
        "created_at": complaint["created_at"],
        "type": "Complaint submitted",
        "detail": f'{complaint["subject"]} · {complaint["status"]}'
    } for complaint in complaints)
    activity.sort(key=lambda item: item["created_at"] or "", reverse=True)

    return {
        "stats": {
            "users": len(users),
            "attendees": user_counts["attendee"],
            "organizers": user_counts["organizer"],
            "venue_managers": user_counts["venue_manager"],
            "events": len(events),
            "pending_events": event_counts["pending"],
            "approved_events": event_counts["approved"],
            "rejected_events": event_counts["rejected"],
            "bookings": len(bookings),
            "successful_payments": sum(p["status"] == "success" for p in payments),
            "failed_payments": sum(p["status"] == "failed" for p in payments),
            "virtual_revenue": round(sum(float(p["amount"]) for p in payments if p["status"] == "success"), 2)
        },
        "activity": activity[:10],
        "registration_trends": by_month(users),
        "events_by_category": sorted(categories.items()),
        "events_by_status": sorted(event_counts.items()),
        "bookings_over_time": by_month(bookings),
        "revenue_over_time": by_month([p for p in payments if p["status"] == "success"], amount=True),
        "popular_events": sorted(
            [[event_names[event_id], count] for event_id, count in popularity.items() if event_id in event_names],
            key=lambda item: item[1], reverse=True
        )[:10],
        "organizer_activity": sorted(
            [[organizer_names[organizer_id], count] for organizer_id, count in organizer_events.items()
             if organizer_id in organizer_names and organizer_names[organizer_id]],
            key=lambda item: item[1], reverse=True
        )[:10]
    }

class EventDecision(BaseModel):
    reason: str = Field("", max_length=1000)

@app.post("/api/admin/events/{id}/{decision}")
def admin_decision(id: int, decision: str, d: EventDecision | None = None, u=Depends(role("admin"))):
    if decision != "rejected":
        raise HTTPException(400, "Administrators can only stop events")
    event = db.table("events").select("status,venue_status").eq("id", id).execute().data
    if not event:
        raise HTTPException(404, "Event not found")
    current = event[0]
    if current["status"] not in ("pending", "approved"):
        raise HTTPException(400, f"This event is already {current['status']}. Refresh the dashboard.")
    reason = (d.reason if d else "").strip()
    if len(reason) < 3:
        raise HTTPException(400, "A rejection reason is required")
    query = db.table("events").update({
        "status": "rejected",
        "rejection_reason": reason
    }).eq("id", id).in_("status", ["pending", "approved"])
    if not query.execute().data:
        raise HTTPException(409, "The event changed while it was being stopped")
    return {"ok": True}

class EventModerationChange(BaseModel):
    status: str = Field(pattern="^rejected$")
    reason: str = Field("", max_length=1000)

@app.put("/api/admin/events/{id}")
def change_event_status(id: int, d: EventModerationChange, u=Depends(role("admin"))):
    reason = d.reason.strip()
    if len(reason) < 3:
        raise HTTPException(400, "A rejection reason is required")
    event = db.table("events").select("status,venue_status").eq("id", id).execute().data
    if not event:
        raise HTTPException(404, "Event not found")
    old = event[0]
    if old["status"] not in ("pending", "approved"):
        raise HTTPException(400, "Only pending or published events can be stopped")
    rows = db.table("events").update({
        "status": "rejected",
        "rejection_reason": reason
    }).eq("id", id).eq("status", old["status"]).select("id").execute().data
    if not rows:
        raise HTTPException(409, "The event changed while it was being moderated")
    return {"ok": True}

class UserChange(BaseModel):
    role: str = Field(pattern="^(attendee|organizer|venue_manager|admin)$")
    active: bool

@app.put("/api/admin/users/{id}")
def change_user(id: str, d: UserChange, u=Depends(role("admin"))):
    if id == u["id"]:
        raise HTTPException(400, "You cannot change your own account")
    existing = db.table("profiles").select("role,active").eq("id", id).execute().data
    if not existing:
        raise HTTPException(404, "User not found")
    if existing[0]["role"] == "admin" and (d.role != "admin" or not d.active):
        other_admins = db.table("profiles").select("id").eq("role", "admin")\
            .eq("active", True).neq("id", id).execute().data
        if not other_admins:
            raise HTTPException(400, "At least one other active administrator must remain")
    if not db.table("profiles").update(d.model_dump()).eq("id", id).select("id").execute().data:
        raise HTTPException(404, "User not found")
    return {"ok": True}

class Name(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)

class Review(BaseModel):
    event_id: int
    rating: int = Field(ge=1, le=5)
    comment: str = Field("", max_length=2000)

class Complaint(BaseModel):
    subject: str = Field(min_length=3, max_length=160)
    message: str = Field(min_length=5, max_length=5000)
    event_id: int | None = None

class Reply(BaseModel):
    response: str = Field(min_length=2, max_length=2000)
    status: str = Field("resolved", pattern="^(open|resolved)$")

class Expense(BaseModel):
    label: str = Field(min_length=2, max_length=160)
    amount: float = Field(gt=0)

class Budget(BaseModel):
    budget: float = Field(ge=0)

class Category(BaseModel):
    name: str = Field(min_length=2, max_length=80)

@app.put("/api/profile")
def update_profile(d: Name, u=Depends(current_user)):
    db.table("profiles").update(d.model_dump()).eq("id", u["id"]).execute()
    return {"ok": True}

@app.get("/api/notifications")
def notifications(u=Depends(current_user)):
    return db.table("notifications").select("*").eq("user_id", u["id"]).order("id", desc=True).execute().data

@app.post("/api/notifications/read")
def read_notifications(u=Depends(current_user)):
    db.table("notifications").update({"read": True}).eq("user_id", u["id"]).execute()
    return {"ok": True}

@app.get("/api/events/{id}")
def event_detail(id: int):
    """A published event, including ones that are over, so its reviews stay visible."""
    rows = db.table("events").select(EVENT).eq("id", id).eq("status", "approved").eq("venue_status", "approved").execute().data
    if not rows:
        raise HTTPException(404, "Event not found")
    return rows[0]

@app.get("/api/events/{id}/reviews")
def event_reviews(id: int):
    return db.table("reviews").select("rating,comment,profiles(full_name)").eq("event_id", id).execute().data

def complaint_events_for(u):
    if u["role"] == "attendee":
        rows = db.table("bookings").select(
            "tickets!inner(event_id,events!inner(id,title))"
        ).eq("user_id", u["id"]).execute().data
        found = {}
        for row in rows:
            event = (row.get("tickets") or {}).get("events")
            if event:
                found[event["id"]] = {"id": event["id"], "title": event["title"]}
        return list(found.values())
    if u["role"] == "organizer":
        return db.table("events").select("id,title").eq("organizer_id", u["id"]).order("title").execute().data
    if u["role"] == "venue_manager":
        rows = db.table("events").select(
            "id,title,venues!inner(manager_id)"
        ).eq("venues.manager_id", u["id"]).execute().data
        return [{"id": event["id"], "title": event["title"]} for event in rows]
    return []

@app.get("/api/reviews")
def reviews(u=Depends(current_user)):
    query = db.table("reviews").select("*, events!inner(title,organizer_id), profiles(full_name)")
    if u["role"] == "attendee":
        query = query.eq("user_id", u["id"])
    elif u["role"] == "organizer":
        query = query.eq("events.organizer_id", u["id"])
    elif u["role"] != "admin":
        raise HTTPException(403, "You do not have permission")
    rows = query.execute().data
    eligible = {}
    if u["role"] == "attendee":
        reviewed = {row["event_id"] for row in rows}
        bookings = db.table("bookings").select(
            "tickets(events(id,title,ends_at))"
        ).eq("user_id", u["id"]).eq("status", "confirmed").execute().data
        for booking in bookings:
            event = booking["tickets"]["events"]
            if event["id"] not in reviewed and datetime.fromisoformat(event["ends_at"]) <= datetime.now(timezone.utc):
                eligible[event["id"]] = event["title"]
    return {"reviews": rows, "eligible": list(eligible.items())}

@app.post("/api/reviews")
def add_review(d: Review, u=Depends(role("attendee"))):
    if d.event_id not in [event_id for event_id, _ in reviews(u)["eligible"]]:
        raise HTTPException(400, "You can review an event once, after attending it")
    db.table("reviews").insert({**d.model_dump(), "user_id": u["id"]}).execute()
    return {"ok": True}

@app.delete("/api/admin/reviews/{id}")
def delete_review(id: int, u=Depends(role("admin"))):
    rows = db.table("reviews").delete().eq("id", id).select("id").execute().data
    if not rows:
        raise HTTPException(404, "Review not found")
    return {"ok": True}

@app.get("/api/complaints")
def complaints(u=Depends(current_user)):
    query = db.table("complaints").select(
        "*, profiles(full_name,email), events(title)"
    ).order("created_at", desc=True)
    if u["role"] != "admin":
        query = query.eq("user_id", u["id"])
    return query.execute().data

@app.get("/api/admin/complaints")
def admin_complaints(u=Depends(role("admin"))):
    return db.table("complaints").select(
        "*, profiles(full_name,email), events(title)"
    ).order("created_at", desc=True).execute().data

@app.get("/api/complaint-events")
def complaint_events(u=Depends(current_user)):
    return complaint_events_for(u)

@app.post("/api/complaints")
def add_complaint(d: Complaint, u=Depends(current_user)):
    if d.event_id is not None and d.event_id not in {event["id"] for event in complaint_events_for(u)}:
        raise HTTPException(403, "You cannot associate a complaint with that event")
    db.table("complaints").insert({**d.model_dump(), "user_id": u["id"]}).execute()
    return {"ok": True}

@app.put("/api/admin/complaints/{id}")
def update_complaint(id: int, d: Reply, u=Depends(role("admin"))):
    response = d.response.strip()
    if len(response) < 2:
        raise HTTPException(400, "A response is required")
    rows = db.table("complaints").update({
        "response": response,
        "status": d.status
    }).eq("id", id).select("user_id,subject").execute().data
    if not rows:
        raise HTTPException(404, "Complaint not found")
    db.table("notifications").insert({
        "user_id": rows[0]["user_id"],
        "message": f'Complaint {d.status}: {rows[0]["subject"]}'
    }).execute()
    return {"ok": True}

@app.get("/api/organizer/finance")
def finance(u=Depends(role("organizer"))):
    rows = db.table("events").select(
        "id,title,budget,expenses(*),tickets(sold,quantity,bookings(amount,status))"
    ).eq("organizer_id", u["id"]).execute().data
    for event in rows:
        event["revenue"] = sum(
            booking["amount"] for ticket in event["tickets"] for booking in ticket["bookings"]
            if booking["status"] == "confirmed"
        )
        event["spent"] = sum(expense["amount"] for expense in event["expenses"])
        event["sold"] = sum(ticket["sold"] for ticket in event["tickets"])
        event["seats"] = sum(ticket["quantity"] for ticket in event["tickets"])
    return rows

@app.post("/api/organizer/events/{id}/expenses")
def add_expense(id: int, d: Expense, u=Depends(role("organizer"))):
    owned("events", id, "organizer_id", u)
    db.table("expenses").insert({**d.model_dump(), "event_id": id}).execute()
    return {"ok": True}

@app.put("/api/organizer/events/{id}/budget")
def set_budget(id: int, d: Budget, u=Depends(role("organizer"))):
    owned("events", id, "organizer_id", u)
    db.table("events").update(d.model_dump()).eq("id", id).execute()
    return {"ok": True}

@app.post("/api/admin/categories")
def add_category(d: Category, u=Depends(role("admin"))):
    db.table("categories").insert(d.model_dump()).execute()
    return {"ok": True}

@app.get("/api/admin/records")
def records(u=Depends(role("admin"))):
    return {
        "venues": db.table("venues").select("*, profiles(full_name,email)").order("id", desc=True).execute().data,
        "bookings": db.table("bookings").select(
            "*, profiles(full_name,email), tickets(name,events(title)), payments(status,amount,created_at)"
        ).order("created_at", desc=True).execute().data
    }

app.mount("/", StaticFiles(directory=Path(__file__).resolve().parent.parent / "static", html=True))
