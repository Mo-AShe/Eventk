const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
let token = sessionStorage.getItem('token'), user = null, opts, forms = {}, acts = {};
const say = (text, err) => { $('#msg').textContent = text; $('#msg').className = err ? 'err' : ''; };

async function api(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, {method, body: body && JSON.stringify(body),
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token}});
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(typeof d.detail === 'string' ? d.detail : d.detail?.map(x => `${x.loc.at(-1)}: ${x.msg}`).join(', ') || 'Request failed');
  return d;
}
async function run(fn, done) {
  say('Loading…');
  try { await fn(); say(done || ''); } catch (e) { say(e.message, true); }
}
function form(id, fields, label, submit) {
  forms[id] = submit;
  return `<form data-id="${id}">${fields}<button>${label}</button></form>`;
}
function button(label, fn, confirmText) {
  const id = 'a' + Object.keys(acts).length;
  acts[id] = {fn, confirmText};
  return `<button data-act="${id}">${label}</button> `;
}
const input = (name, label, type = 'text', value = '', extra = 'required') =>
  `<label>${label}<br><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const select = (name, label, list, value) => `<label>${label}<br><select name="${name}">` +
  list.map(([v, t]) => `<option value="${esc(v)}" ${v == value ? 'selected' : ''}>${esc(t)}</option>`).join('') + '</select></label>';
const grid = (list, card) => list.length ? `<div class="grid">${list.map(x => `<article>${card(x)}</article>`).join('')}</div>` : '<p class="empty-state">Nothing here yet.</p>';
const when = d => new Date(d).toLocaleString();
const local = d => d ? new Date(new Date(d) - new Date(d).getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : '';
const badge = s => `<span class="badge ${s}">${s}</span>`;
const dateStamp = d => { const x = new Date(d); return `<div class="date"><b>${x.getDate()}</b> ${x.toLocaleString([], {month: 'long', year: 'numeric'})}, ${x.toLocaleTimeString([], {timeStyle: 'short'})}</div>`; };
const act = (path, method, body) => async () => { await api(path, method, body); await render(); };

const url = h => { const [n, id] = h.split('/'); return (n === 'home' ? 'index' : n) + '.html' + (id ? '?id=' + id : ''); };
const save = () => sessionStorage.setItem('state', JSON.stringify({filters, cart, after}));
const go = h => { save(); location.href = url(h); };
const link = (h, text, cls = 'button') => `<a class="${cls}" href="${url(h)}">${text}</a>`;
let {filters = {}, cart = null, after = null} = JSON.parse(sessionStorage.getItem('state') || '{}'), seq = 0;
const getEvents = q => api('events?' + new URLSearchParams(Object.entries(q || {}).filter(x => x[1])));
const find = (list, id) => { const x = list.find(i => String(i.id) === id); if (!x) throw Error('Not found or no longer available'); return x; };
const place = e => `${esc(e.venues.name)}, ${esc(e.venues.city)}`;

const eventCard = e => `${e.image_url ? `<img src="${esc(e.image_url)}" alt="">` : ''}${dateStamp(e.starts_at)}
  <h3>${esc(e.title)}</h3><p><span class="badge">${esc(e.categories.name)}</span><br>${place(e)}</p>${link('event/' + e.id, 'View details')}`;
const ticketCard = b => `<h3>${esc(b.tickets.events.title)}</h3><p>${when(b.tickets.events.starts_at)}<br>${esc(b.tickets.events.venues.name)}<br>
  ${esc(b.tickets.name)} × ${b.qty}, total ${b.amount} ${badge(b.status)}</p>${b.digital_tickets.map(t => `<p><code>${t.code}</code></p>`).join('')}`;

function eventForm(e = {}) {
  const fields = input('title', 'Title', 'text', e.title) +
    `<label>Description<br><textarea name="description" required minlength="10">${esc(e.description)}</textarea></label>` +
    select('category_id', 'Category', opts.categories.map(c => [c.id, c.name]), e.category_id) +
    select('venue_id', 'Venue', opts.venues.map(v => [v.id, `${v.name}, ${v.city} (${v.capacity})`]), e.venue_id) +
    input('starts_at', 'Starts', 'datetime-local', local(e.starts_at)) + input('ends_at', 'Ends', 'datetime-local', local(e.ends_at)) +
    input('image_url', 'Image link (https)', 'url', e.image_url, '');
  return form('ev', fields, e.id ? 'Save changes' : 'Create draft', async d => {
    d.starts_at = new Date(d.starts_at).toISOString(); d.ends_at = new Date(d.ends_at).toISOString();
    await api('organizer/events' + (e.id ? '/' + e.id : ''), e.id ? 'PUT' : 'POST', d);
    e.id ? await render() : go('events');
  });
}
const venueForm = (v = {}) => form('v', input('name', 'Name', 'text', v.name) + input('city', 'City', 'text', v.city) +
  input('address', 'Address', 'text', v.address) + input('capacity', 'Capacity', 'number', v.capacity, 'min="1" required') +
  input('facilities', 'Facilities', 'text', v.facilities, '') + select('available', 'Availability', [['true', 'Available'], ['false', 'Unavailable']], String(v.available ?? true)),
  v.id ? 'Save venue' : 'Add venue', x => act('manager/venues' + (v.id ? '/' + v.id : ''), v.id ? 'PUT' : 'POST', x)());
const decide = (base, e) => ['approved', 'rejected'].map(s => button(s === 'approved' ? 'Approve' : 'Reject', act(`${base}/${e.id}/${s}`, 'POST'), `Mark as ${s}?`)).join('');

const visitor = {
  async home() {
    return `<section class="hero"><h1>Find your next event</h1><p>Browse, book and keep your tickets in one place.</p>${link('explore', 'Explore events')}</section>
      <h2>Coming up</h2>${grid((await getEvents()).slice(0, 6), eventCard)}`;
  },
  async explore() {
    const fields = input('q', 'Search', 'text', filters.q, '') + input('city', 'City', 'text', filters.city, '') +
      select('category', 'Category', [['', 'All'], ...opts.categories.map(c => [c.id, c.name])], filters.category) +
      input('date', 'Date', 'date', filters.date, '') + input('max_price', 'Maximum price', 'number', filters.max_price, 'min="0"');
    return '<h1>Explore events</h1>' + form('search', fields, 'Search', async d => { filters = d; save(); await render(); }) + grid(await getEvents(filters), eventCard);
  },
  async categories() {
    return '<h1>Categories</h1>' + grid(opts.categories, c => `<h3>${esc(c.name)}</h3>` + button('Show events', () => { filters = {category: c.id}; go('explore'); }));
  },
  async about() { return '<h1>About Eventk</h1><p>Eventk connects attendees, organizers and venues. This is an academic project: all payments are simulated.</p>'; },
  async event(id) {
    const e = find(await getEvents(), id);
    const canBook = !user || user.role === 'attendee';
    const said = await api(`events/${e.id}/reviews`);
    return `<article>${e.image_url ? `<img src="${esc(e.image_url)}" alt="">` : ''}${dateStamp(e.starts_at)}<h1>${esc(e.title)}</h1>
      <p>${place(e)}<br>${esc(e.venues.address)}</p><p>${esc(e.description)}</p>${e.tickets.map(t => `<p><b>${esc(t.name)}</b>: ${t.price} (${t.quantity - t.sold} left)</p>`).join('')}
      ${canBook ? button('Book now', () => { if (user) return go('book/' + id); after = 'book/' + id; go('login'); }) : ''}<h2>Reviews</h2>${said.map(r => `<p>${'★'.repeat(r.rating)} ${esc(r.profiles.full_name)}: ${esc(r.comment)}</p>`).join('') || '<p>No reviews yet.</p>'}</article>`;
  },
  async login() {
    const creds = input('email', 'Email', 'email') + input('password', 'Password', 'password', '', 'required minlength="8"');
    return '<section class="auth-page"><h1>Welcome back</h1><article class="auth-card"><p>Log in to continue to your Eventk account.</p>' + form('login', creds, 'Log in', async d => {
      token = (await api('login', 'POST', d)).token; sessionStorage.setItem('token', token); user = await api('me');
      const next = user.role === 'attendee' && after || 'home'; after = null; go(next);
    }) + '</article></section>';
  },
  async register() {
    const creds = input('email', 'Email', 'email') + input('password', 'Password', 'password', '', 'required minlength="8"');
    return '<section class="auth-page"><h1>Create your account</h1><article class="auth-card"><p>Join Eventk to discover and manage events.</p>' +
      form('reg', input('full_name', 'Full name') + creds +
      select('role', 'I am an', [['attendee', 'Attendee'], ['organizer', 'Organizer'], ['venue_manager', 'Venue manager']]), 'Register', async d => {
        await api('register', 'POST', d); alert('Account created. Confirm your email if asked, then log in.'); go('login');
      }) + '<p class="auth-switch">Already have an account? ' + link('login', 'Log in', 'auth-link') + '</p></article></section>';
  }
};

const profile = async () => `<h1>My profile</h1><article><h3>${esc(user.full_name)}</h3><p>${esc(user.email)}<br>${badge(user.role)}</p></article>`;
const roles = {
  attendee: {
    home: visitor.home, explore: visitor.explore, event: visitor.event, profile,
    async book(id) {
      const e = find(await getEvents(), id), open = e.tickets.filter(t => t.quantity > t.sold);
      if (!open.length) return '<h1>Sold out</h1>' + link('explore', 'Find another event');
      return `<h1>Step 1 of 3: select tickets</h1><article><h3>${esc(e.title)}</h3>` + form('pick',
        select('ticket', 'Ticket type', open.map(t => [t.id, `${t.name}: ${t.price} (${t.quantity - t.sold} left)`])) +
        input('qty', 'Quantity', 'number', 1, 'min="1" max="10" required'), 'Continue', async d => {
          cart = {event: e, ticket: find(open, d.ticket), qty: +d.qty}; go('summary');
        }) + '</article>';
    },
    async summary() {
      if (!cart) return '<h1>No booking in progress</h1>' + link('explore', 'Explore events');
      return `<h1>Step 2 of 3: booking summary</h1><article><h3>${esc(cart.event.title)}</h3><p>${esc(cart.ticket.name)} × ${cart.qty}<br><b>Total: ${(cart.ticket.price * cart.qty).toFixed(2)}</b></p>
        ${link('pay', 'Continue to payment')} ${link('book/' + cart.event.id, 'Change')}</article>`;
    },
    async pay() {
      if (!cart) return roles.attendee.summary();
      return '<h1>Step 3 of 3: virtual payment</h1><article><p>No real money is used.</p>' + form('pay',
        select('success', 'Simulated result', [['true', 'Success'], ['false', 'Failure']]), 'Pay now', async d => {
          const ok = d.success === 'true';
          await api('bookings', 'POST', {ticket_id: cart.ticket.id, qty: cart.qty, success: ok});
          if (!ok) throw Error('Payment failed (simulated). No tickets were booked.');
          cart = null; go('done');
        }) + '</article>';
    },
    async done() {
      const b = (await api('bookings')).find(x => x.status === 'confirmed');
      return '<h1>Booking confirmed</h1>' + grid(b ? [b] : [], ticketCard) + link('tickets', 'All my tickets');
    },
    async bookings() { return '<h1>My bookings</h1>' + grid(await api('bookings'), b => `<h3>${esc(b.tickets.events.title)}</h3><p>${badge(b.status)}</p>${link('booking/' + b.id, 'Booking details')}`); },
    async booking(id) { return '<h1>Booking details</h1>' + grid([find(await api('bookings'), id)], ticketCard); },
    async tickets() { return '<h1>My tickets</h1>' + grid((await api('bookings')).filter(b => b.status === 'confirmed'), ticketCard); }
  },
  organizer: {
    profile,
    async home() {
      const list = await api('organizer/events');
      return '<h1>Dashboard</h1>' + grid([['Events', list.length], ['Tickets sold', list.reduce((n, e) => n + e.sold, 0)],
        ['Revenue', list.reduce((n, e) => n + e.revenue, 0)]], ([k, v]) => `<h3>${v}</h3>${k}`);
    },
    async events() { return '<h1>My events</h1>' + grid(await api('organizer/events'), e => `<h3>${esc(e.title)}</h3><p>${when(e.starts_at)}<br>${badge(e.status)}</p>${link('manage/' + e.id, 'Manage')}`); },
    async create() { return '<h1>Create event</h1>' + (opts.venues.length ? eventForm() : '<p>A venue manager must add a venue first.</p>'); },
    async manage(id) {
      const e = find(await api('organizer/events'), id), path = 'organizer/events/' + id, open = ['draft', 'rejected'].includes(e.status);
      const people = await api(path + '/attendees');
      return `<h1>${esc(e.title)}</h1><p>Event: ${badge(e.status)} Venue: ${badge(e.venue_status)}<br>Sold: ${e.sold}, revenue: ${e.revenue}</p>
        ${open ? button('Submit for approval', act(path + '/submit', 'POST'), 'Submit this event?') : ''}
        <h2>Tickets</h2>${grid(e.tickets, t => `<h3>${esc(t.name)}</h3>${t.price}, ${t.sold}/${t.quantity} sold`)}
        ${open ? form('t', input('name', 'Name') + input('price', 'Price', 'number', '', 'min="0" step="0.01" required') + input('quantity', 'Quantity', 'number', '', 'min="1" required'), 'Add ticket type', d => act(path + '/tickets', 'POST', d)()) : ''}
        <h2>Attendees</h2>${grid(people, r => `<h3>${esc(r.profiles.full_name)}</h3>${esc(r.profiles.email)}<br>${r.qty} × ${esc(r.tickets.name)}`)}
        ${open ? '<h2>Edit event</h2>' + eventForm(e) : ''}`;
    }
  },
  venue_manager: {
    profile,
    async home() {
      const d = await api('manager');
      return '<h1>Dashboard</h1>' + grid([['My venues', d.venues.length, 'venues'], ['Pending requests', d.requests.filter(e => e.venue_status === 'pending').length, 'requests']],
        ([k, v, h]) => `<h3>${v}</h3>${link(h, k)}`);
    },
    async venues() { return '<h1>My venues</h1>' + grid((await api('manager')).venues, v => `<h3>${esc(v.name)}</h3><p>${esc(v.city)}, capacity ${v.capacity}</p>${link('venue/' + v.id, 'Details and availability')}`) + '<h2>Add a venue</h2>' + venueForm(); },
    async venue(id) { const v = find((await api('manager')).venues, id); return `<h1>${esc(v.name)}</h1>` + venueForm(v); },
    async requests() {
      const list = (await api('manager')).requests.filter(e => e.venue_status === 'pending' && e.status === 'pending');
      return '<h1>Booking requests</h1>' + grid(list, e => `<h3>${esc(e.title)}</h3><p>${esc(e.venues.name)}<br>${when(e.starts_at)} to ${when(e.ends_at)}</p>${decide('manager/events', e)}`);
    },
    async schedule() { return '<h1>Scheduled events</h1>' + grid((await api('manager')).requests.filter(e => e.venue_status === 'approved'), e => `${dateStamp(e.starts_at)}<h3>${esc(e.title)}</h3>${esc(e.venues.name)} ${badge(e.status)}`); }
  },
  admin: {
    profile,
    async home() { return '<h1>Dashboard</h1>' + grid(Object.entries((await api('admin')).stats), ([k, v]) => `<h3>${v}</h3>${k}`); },
    async users() {
      return '<h1>User management</h1>' + grid((await api('admin')).users, u => `<h3>${esc(u.full_name)}</h3><p>${esc(u.email)}</p>` + (u.id === user.id ? 'Your account' :
        form('u' + u.id, select('role', 'Role', ['attendee', 'organizer', 'venue_manager', 'admin'].map(r => [r, r]), u.role) +
          select('active', 'Account', [['true', 'Active'], ['false', 'Disabled']], String(u.active)), 'Save user',
          async x => { if (confirm('Change this account?')) await act('admin/users/' + u.id, 'PUT', x)(); })));
    },
    async events() {
      const list = (await api('admin')).events;
      const card = e => `<h3>${esc(e.title)}</h3><p>${esc(e.description)}<br>${esc(e.venues.name)}, ${when(e.starts_at)}<br>Venue: ${badge(e.venue_status)} Event: ${badge(e.status)}</p>`;
      return '<h1>Pending events</h1>' + grid(list.filter(e => e.status === 'pending'), e => card(e) + decide('admin/events', e)) +
        '<h2>Published events</h2>' + grid(list.filter(e => e.status === 'approved'), card);
    }
  }
};

const menus = {
  visitor: {home: 'Home', explore: 'Explore', categories: 'Categories', about: 'About', login: 'Log in', register: 'Create account'},
  attendee: {home: 'Home', explore: 'Explore events', bookings: 'My bookings', tickets: 'My tickets', profile: 'My profile'},
  organizer: {home: 'Dashboard', events: 'My events', create: 'Create event', profile: 'Profile'},
  venue_manager: {home: 'Dashboard', venues: 'My venues', requests: 'Booking requests', schedule: 'Scheduled events', profile: 'Profile'},
  admin: {home: 'Dashboard', users: 'Users', events: 'Events', profile: 'Profile'}
};
const row = (title, body) => `<h3>${esc(title)}</h3>${body}`;
const bars = (items) => { const max = Math.max(1, ...items.map(i => i[1])); return grid(items, ([k, v]) => row(k, `<progress max="${max}" value="${v}"></progress> ${v}`)); };
const reviewCard = r => row(r.events.title, `${'★'.repeat(r.rating)} by ${esc(r.profiles.full_name)}<p>${esc(r.comment)}</p>`);
const notifications = async () => '<h1>Notifications</h1>' + button('Mark all as read', act('notifications/read', 'POST')) +
  grid(await api('notifications'), n => `<p>${n.read ? '' : badge('new')} ${esc(n.message)}</p><small>${when(n.created_at)}</small>`);
const account = async () => {
  const mine = user.role === 'admin' ? [] : await api('complaints');
  return `<h1>My profile</h1><article><p>${esc(user.email)} ${badge(user.role)}</p>` + form('profile', input('full_name', 'Full name', 'text', user.full_name), 'Save name',
    async d => { await api('profile', 'PUT', d); user = await api('me'); await render(); }) + '</article>' +
    (user.role === 'admin' ? '' : '<h2>Complaints</h2>' + form('complain', input('subject', 'Subject') + input('message', 'What happened?'), 'Send complaint', d => act('complaints', 'POST', d)()) +
    grid(mine, c => row(c.subject, `${badge(c.status)}<p>${esc(c.message)}</p>${esc(c.response)}`)));
};
for (const r in roles) Object.assign(roles[r], {notifications, profile: account});

Object.assign(roles.attendee, {async reviews() {
  const d = await api('reviews');
  return '<h1>My reviews</h1>' + (d.eligible.length ? form('review', select('event_id', 'Event you attended', d.eligible) + select('rating', 'Rating', [5, 4, 3, 2, 1].map(n => [n, n + ' stars'])) +
    input('comment', 'Comment', 'text', '', ''), 'Submit review', x => act('reviews', 'POST', x)()) : '<p>You can review an event after it ends.</p>') + grid(d.reviews, reviewCard);
}});

const finances = () => api('organizer/finance');
Object.assign(roles.organizer, {
  async tickets() { return '<h1>Tickets</h1>' + grid(await api('organizer/events'), e => row(e.title, e.tickets.map(t => `<p>${esc(t.name)}: ${t.price}, ${t.sold}/${t.quantity} sold</p>`).join('') + link('manage/' + e.id, 'Manage'))); },
  async attendees() {
    const list = await api('organizer/events'), people = await Promise.all(list.map(e => api(`organizer/events/${e.id}/attendees`)));
    return '<h1>Attendees</h1>' + grid(list.map((e, i) => [e, people[i]]), ([e, p]) => row(e.title, p.map(r => `<p>${esc(r.profiles.full_name)} (${esc(r.profiles.email)}) × ${r.qty}</p>`).join('') || 'No attendees yet.'));
  },
  async requests() { return '<h1>Venue requests</h1>' + grid((await api('organizer/events')).filter(e => e.status !== 'draft'), e => row(e.title, `${esc(e.venues.name)} ${badge(e.venue_status)}`)); },
  async finance() {
    return '<h1>Finance and expenses</h1>' + grid(await finances(), e => row(e.title, `<p>Revenue ${e.revenue}, spent ${e.spent}, profit ${(e.revenue - e.spent).toFixed(2)}<br>Budget left ${(e.budget - e.spent).toFixed(2)}</p>
      ${e.expenses.map(x => `<p>${esc(x.label)}: ${x.amount}</p>`).join('')}` +
      form('b' + e.id, input('budget', 'Budget', 'number', e.budget, 'min="0" step="0.01" required'), 'Save budget', d => act(`organizer/events/${e.id}/budget`, 'PUT', d)()) +
      form('x' + e.id, input('label', 'Expense') + input('amount', 'Amount', 'number', '', 'min="0.01" step="0.01" required'), 'Add expense', d => act(`organizer/events/${e.id}/expenses`, 'POST', d)())));
  },
  async analytics() { const l = await finances(); return '<h1>Analytics</h1><h2>Tickets sold</h2>' + bars(l.map(e => [e.title, e.sold])) + '<h2>Revenue</h2>' + bars(l.map(e => [e.title, e.revenue])); },
  async reviews() { return '<h1>Reviews</h1>' + grid((await api('reviews')).reviews, reviewCard); }
});

roles.venue_manager.calendar = async () => {
  const d = await api('manager');
  return '<h1>Availability calendar</h1>' + grid(d.venues, v => row(v.name, `${badge(v.available ? 'approved' : 'rejected').replace(/>\w+</, v.available ? '>available<' : '>unavailable<')}` +
    d.requests.filter(e => e.venue_id === v.id && e.venue_status === 'approved').map(e => `<p>${when(e.starts_at)} to ${when(e.ends_at)}: ${esc(e.title)}</p>`).join('') + link('venue/' + v.id, 'Change availability')));
};

const records = () => api('admin/records');
Object.assign(roles.admin, {
  async categories() { return '<h1>Categories</h1>' + form('cat', input('name', 'New category'), 'Add category', d => act('admin/categories', 'POST', d)()) + grid(opts.categories, c => row(c.name, '')); },
  async venues() { return '<h1>Venue monitoring</h1>' + grid((await records()).venues, v => row(v.name, `${esc(v.city)}, capacity ${v.capacity}<br>Manager: ${esc(v.profiles.full_name)}`)); },
  async bookings() { return '<h1>Bookings</h1>' + grid((await records()).bookings, b => row(b.tickets.events.title, `${esc(b.profiles.full_name)}: ${esc(b.tickets.name)} × ${b.qty} ${badge(b.status)}`)); },
  async payments() { return '<h1>Virtual payments</h1>' + grid((await records()).bookings, b => row(b.tickets.events.title, `${esc(b.profiles.full_name)}: ${b.amount} ${badge(b.status)}<br>${when(b.created_at)}`)); },
  async complaints() {
    return '<h1>Complaints</h1>' + grid(await api('complaints'), c => row(c.subject, `${esc(c.profiles.full_name)} ${badge(c.status)}<p>${esc(c.message)}</p>${esc(c.response)}` +
      (c.status === 'open' ? form('c' + c.id, input('response', 'Response'), 'Resolve', d => act('admin/complaints/' + c.id, 'PUT', d)()) : '')));
  },
  async reviews() { return '<h1>Reviews</h1>' + grid((await api('reviews')).reviews, r => reviewCard(r) + button('Delete review', act('admin/reviews/' + r.id, 'DELETE'), 'Delete this review?')); },
  async reports() {
    const totals = {};
    (await records()).bookings.filter(b => b.status === 'confirmed').forEach(b => { const t = b.tickets.events.title; totals[t] = (totals[t] || 0) + b.amount; });
    return '<h1>Reports</h1><h2>Virtual revenue by event</h2>' + bars(Object.entries(totals));
  }
});

Object.assign(menus.attendee, {reviews: 'My reviews', notifications: 'Notifications'});
menus.organizer = {home: 'Dashboard', events: 'My events', create: 'Create event', tickets: 'Tickets', attendees: 'Attendees', requests: 'Venue requests', finance: 'Finance', analytics: 'Analytics', reviews: 'Reviews', notifications: 'Notifications', profile: 'Profile'};
menus.venue_manager = {home: 'Dashboard', venues: 'My venues', requests: 'Booking requests', calendar: 'Availability', schedule: 'Scheduled events', notifications: 'Notifications', profile: 'Profile'};
menus.admin = {home: 'Dashboard', users: 'Users', events: 'Events', categories: 'Categories', venues: 'Venues', bookings: 'Bookings', payments: 'Payments', complaints: 'Complaints', reviews: 'Reviews', reports: 'Reports', notifications: 'Notifications', profile: 'Profile'};

const logout = () => { token = user = cart = after = null; sessionStorage.removeItem('token'); sessionStorage.removeItem('state'); };

async function render() {
  const n = ++seq, who = user?.role || 'visitor', pages = user ? roles[who] : visitor;
  let name = location.pathname.split('/').pop().replace('.html', '');
  if (name === 'index') name = 'home';
  const id = new URLSearchParams(location.search).get('id');
  if (!Object.hasOwn(pages, name)) name = 'home';
  forms = {}; acts = {};
  opts = await api('options');
  const html = await pages[name](id);
  if (n !== seq) return;
  $('#nav').innerHTML = Object.entries(menus[who])
    .filter(([h]) => !(who === 'visitor' && name === 'login' && h === 'register'))
    .map(([h, t]) => `<a href="${url(h)}" ${h === name ? 'aria-current="page"' : ''}>${t}</a>`).join('') +
    (user ? button('Log out', () => { logout(); go('home'); }) : '');
  $('#main').innerHTML = html;
}
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, b = e.submitter, data = Object.fromEntries(new FormData(f));
  b.disabled = true;
  await run(() => forms[f.dataset.id](data), f.dataset.id === 'search' ? '' : 'Done');
  b.disabled = false;
});
document.addEventListener('click', e => {
  const a = acts[e.target.dataset.act];
  if (a && (!a.confirmText || confirm(a.confirmText))) run(a.fn);
});
$('#home').onclick = e => { e.preventDefault(); go('home'); };
run(async () => {
  if (token) try { user = await api('me'); } catch { logout(); }
  await render();
});
