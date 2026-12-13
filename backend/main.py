import os
import base64
from datetime import datetime, timezone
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
EVENT = "*, categories(name), venues(name,city,address,capacity), tickets(*)"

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
        auth_client().auth.sign_up({"email": d.email, "password": d.password,
            "options": {"data": {"full_name": d.full_name, "role": d.role}}})
    except Exception as e:
        raise HTTPException(400, str(e))
    return {"ok": True}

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
def events(q: str = "", city: str = "", category: str = "", date: str = "", max_price: float | None = None):
    rows = db.table("events").select(EVENT).eq("status", "approved").eq("venue_status", "approved").order("starts_at").execute().data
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
        if start_at <= datetime.now(timezone.utc):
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
        if date and not start.startswith(date):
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
    rows = db.table("events").select("*, venues(name), tickets(*, bookings(amount,status))")\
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

@app.post("/api/organizer/events/{id}/photo")
async def upload_event_photo(id: int, photo: UploadFile = File(...), u=Depends(role("organizer"))):
    owned("events", id, "organizer_id", u)
    if not photo.content_type or not photo.content_type.startswith("image/"):
        raise HTTPException(400, "Only image files can be uploaded")
    data = await photo.read()
    if not data:
        raise HTTPException(400, "The photo is empty")
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(400, "The photo must be 5 MB or smaller")
    db.table("events").update({
        "image_data": base64.b64encode(data).decode("ascii"),
        "image_mime": photo.content_type
    }).eq("id", id).execute()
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
    return Response(content=data, media_type=rows[0].get("image_mime") or "application/octet-stream")

def editable(id, u):
    e = owned("events", id, "organizer_id", u)
    if e["status"] not in ("draft", "rejected"):
        raise HTTPException(400, "Only draft or rejected events can be changed")
    return e

@app.put("/api/organizer/events/{id}")
def edit_event(id: int, d: Event, u=Depends(role("organizer"))):
    e = editable(id, u)
    values = event_values(d)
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
    editable(id, u)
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
        "requests": db.table("events").select("*, venues!inner(name,manager_id)")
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
    evs = db.table("events").select("*, venues(name)").neq("status", "draft").execute().data
    paid = db.table("payments").select("amount").eq("status", "success").execute().data
    return {"users": users, "events": evs, "stats": {"Users": len(users),
        "Published events": sum(e["status"] == "approved" for e in evs),
        "Paid bookings": len(paid), "Virtual revenue": round(sum(p["amount"] for p in paid), 2)}}

class EventRejection(BaseModel):
    reason: str = Field(min_length=3, max_length=1000)

@app.post("/api/admin/events/{id}/{decision}")
def admin_decision(id: int, decision: str, d: EventRejection, u=Depends(role("admin"))):
    if decision != "rejected":
        raise HTTPException(400, "Administrators can only stop events")
    event = db.table("events").select("status,venue_status").eq("id", id).execute().data
    if not event:
        raise HTTPException(404, "Event not found")
    current = event[0]
    if current["status"] not in ("pending", "approved"):
        raise HTTPException(400, f"This event is already {current['status']}. Refresh the dashboard.")
    reason = d.reason.strip()
    if len(reason) < 3:
        raise HTTPException(400, "A rejection reason is required")
    rows = db.table("events").update({
        "status": "rejected",
        "rejection_reason": reason
    }).eq("id", id).in_("status", ["pending", "approved"]).execute().data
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
    db.table("profiles").update(d.model_dump()).eq("id", id).execute()
    return {"ok": True}

class Name(BaseModel):
    full_name: str = Field(min_length=2)
class Review(BaseModel):
    event_id: int
    rating: int = Field(ge=1, le=5)
    comment: str = ""
class Complaint(BaseModel):
    subject: str = Field(min_length=3)
    message: str = Field(min_length=5)
class Reply(BaseModel):
    response: str = Field(min_length=2)
class Expense(BaseModel):
    label: str = Field(min_length=2)
    amount: float = Field(gt=0)
class Budget(BaseModel):
    budget: float = Field(ge=0)
class Category(BaseModel):
    name: str = Field(min_length=2)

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

@app.get("/api/events/{id}/reviews")
def event_reviews(id: int):
    return db.table("reviews").select("rating,comment,profiles(full_name)").eq("event_id", id).execute().data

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
        done = {r["event_id"] for r in rows}
        for b in db.table("bookings").select("tickets(events(id,title,ends_at))").eq("user_id", u["id"]).eq("status", "confirmed").execute().data:
            e = b["tickets"]["events"]
            if e["id"] not in done and datetime.fromisoformat(e["ends_at"]) <= datetime.now(timezone.utc):
                eligible[e["id"]] = e["title"]
    return {"reviews": rows, "eligible": list(eligible.items())}

@app.post("/api/reviews")
def add_review(d: Review, u=Depends(role("attendee"))):
    if d.event_id not in [i for i, _ in reviews(u)["eligible"]]:
        raise HTTPException(400, "You can review an event once, after attending it")
    db.table("reviews").insert({**d.model_dump(), "user_id": u["id"]}).execute()
    return {"ok": True}

@app.delete("/api/admin/reviews/{id}")
def delete_review(id: int, u=Depends(role("admin"))):
    db.table("reviews").delete().eq("id", id).execute()
    return {"ok": True}

@app.get("/api/complaints")
def complaints(u=Depends(current_user)):
    query = db.table("complaints").select("*, profiles(full_name)").order("id", desc=True)
    if u["role"] != "admin":
        query = query.eq("user_id", u["id"])
    return query.execute().data

@app.post("/api/complaints")
def add_complaint(d: Complaint, u=Depends(current_user)):
    db.table("complaints").insert({**d.model_dump(), "user_id": u["id"]}).execute()
    return {"ok": True}

@app.put("/api/admin/complaints/{id}")
def resolve(id: int, d: Reply, u=Depends(role("admin"))):
    rows = db.table("complaints").update({"response": d.response, "status": "resolved"}).eq("id", id).execute().data
    if rows:
        db.table("notifications").insert({"user_id": rows[0]["user_id"], "message": "Complaint resolved: " + rows[0]["subject"]}).execute()
    return {"ok": True}

@app.get("/api/organizer/finance")
def finance(u=Depends(role("organizer"))):
    rows = db.table("events").select("id,title,budget,expenses(*),tickets(sold,quantity,bookings(amount,status))").eq("organizer_id", u["id"]).execute().data
    for e in rows:
        e["revenue"] = sum(b["amount"] for t in e["tickets"] for b in t["bookings"] if b["status"] == "confirmed")
        e["spent"] = sum(x["amount"] for x in e["expenses"])
        e["sold"] = sum(t["sold"] for t in e["tickets"])
        e["seats"] = sum(t["quantity"] for t in e["tickets"])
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
    return {"venues": db.table("venues").select("*, profiles(full_name)").execute().data,
        "bookings": db.table("bookings").select("*, profiles(full_name), tickets(name,events(title)), payments(status,amount)").order("id", desc=True).execute().data}

app.mount("/", StaticFiles(directory="static", html=True))
