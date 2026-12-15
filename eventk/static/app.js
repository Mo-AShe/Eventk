const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
let token = sessionStorage.getItem('token'), user = null, opts, forms = {}, acts = {}, adminFilters = {};
const say = (text, err) => { $('#msg').textContent = text; $('#msg').className = err ? 'err' : ''; };

async function api(path, method = 'GET', body) {
  const isForm = body instanceof FormData;
  const r = await fetch('/api/' + path, {method, body: body && (isForm ? body : JSON.stringify(body)),
    headers: isForm ? {Authorization: 'Bearer ' + token} : {'Content-Type': 'application/json', Authorization: 'Bearer ' + token}});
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
const table = (headers, rows, empty = 'No records to display.') => rows.length
  ? `<div class="tw"><table><thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map((cell, i) => `<td data-label="${esc(headers[i])}">${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  : `<p class="empty-state">${esc(empty)}</p>`;
const filterForm = (id, fields) => form(id, fields, 'Apply filters', async values => {
  adminFilters[id] = values;
  await render();
});
const matches = (text, query) => !query || String(text ?? '').toLowerCase().includes(query.toLowerCase());
const chart = (title, items) => {
  const max = Math.max(1, ...items.map(item => Number(item[1]) || 0));
  const rows = items.map(([name, value]) =>
    `<div class="chart-row"><span>${esc(name)}</span><progress max="${max}" value="${Number(value) || 0}"></progress><b>${esc(value)}</b></div>`
  ).join('');
  return `<section class="admin-chart"><h3>${esc(title)}</h3>${rows || '<p class="empty-state">No data available yet.</p>'}</section>`;
};
const statCard = (label, value, note = '', action = '') => `<article class="stat-card"><span>${esc(label)}</span><strong>${esc(value)}</strong>${note ? `<small>${esc(note)}</small>` : ''}${action}</article>`;
const money = v => 'EGP ' + Number(v || 0).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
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
const getEvents = q => api('events?' + new URLSearchParams([...Object.entries(q || {}).filter(x => x[1]),
  ...(q?.date ? [['tz_offset', new Date(q.date + 'T12:00').getTimezoneOffset()]] : [])]));
const find = (list, id) => { const x = list.find(i => String(i.id) === id); if (!x) throw Error('Not found or no longer available'); return x; };
const place = e => `${esc(e.venues.name)}, ${esc(e.venues.city)}`;
const eventPhoto = e => e.image_mime ? `/api/events/${e.id}/photo` : '';

const eventCard = e => `${eventPhoto(e) ? `<img src="${esc(eventPhoto(e))}" alt="">` : ''}${dateStamp(e.starts_at)}
  <h3>${esc(e.title)}</h3><p><span class="badge">${esc(e.categories.name)}</span><br>${place(e)}</p>${link('event/' + e.id, 'View details')}`;
const ticketCard = b => `<h3>${esc(b.tickets.events.title)}</h3><p>${when(b.tickets.events.starts_at)}<br>${esc(b.tickets.events.venues.name)}<br>
  ${esc(b.tickets.name)} × ${b.qty}, total ${money(b.amount)} ${badge(b.status)}</p>${b.digital_tickets.map(t => `<p><code>${t.code}</code></p>`).join('')}`;

function eventForm(e = {}) {
  const fields = input('title', 'Title', 'text', e.title) +
    `<label>Description<br><textarea name="description" required minlength="10">${esc(e.description)}</textarea></label>` +
    select('category_id', 'Category', opts.categories.map(c => [c.id, c.name]), e.category_id) +
    select('venue_id', 'Venue', opts.venues.map(v => [v.id, `${v.name}, ${v.city} (${v.capacity})`]), e.venue_id) +
    input('starts_at', 'Starts', 'datetime-local', local(e.starts_at)) + input('ends_at', 'Ends', 'datetime-local', local(e.ends_at)) +
    `<label>Event photo<br><input name="photo" type="file" accept="image/jpeg,image/png,image/webp" ${e.id ? '' : 'required'}></label>` +
    (e.image_mime ? `<img class="event-photo-preview" src="/api/events/${e.id}/photo" alt="Current event photo">` : '') +
    (e.id ? '' :
      input('ticket_name', 'Ticket name', 'text', 'General admission') +
      input('ticket_price', 'Ticket price (EGP)', 'number', '0', 'min="0" step="0.01" required') +
      input('ticket_quantity', 'Ticket quantity', 'number', '', 'min="1" required'));
  return form('ev', fields, e.id ? 'Save changes' : 'Publish event', async d => {
    let photo = null;
    if (d instanceof FormData) {
      photo = d.get('photo');
      if (photo && photo.size) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(photo.type)) throw Error('Please select a JPEG, PNG or WebP image.');
        if (photo.size > 4 * 1024 * 1024) throw Error('The event photo must be 4 MB or smaller.');
      }
      d = Object.fromEntries([...d.entries()].filter(([key, value]) => key !== 'photo'));
      delete d.image_url;
    }
    d.starts_at = new Date(d.starts_at).toISOString(); d.ends_at = new Date(d.ends_at).toISOString();
    if (!e.id) {
      d.tickets = [{
        name: d.ticket_name,
        price: Number(d.ticket_price),
        quantity: Number(d.ticket_quantity)
      }];
      delete d.ticket_name;
      delete d.ticket_price;
      delete d.ticket_quantity;
    }
    const result = await api('organizer/events' + (e.id ? '/' + e.id : ''), e.id ? 'PUT' : 'POST', d);
    if (photo && photo.size) {
      const photoForm = new FormData();
      photoForm.append('photo', photo);
      await api(`organizer/events/${e.id || result.id}/photo`, 'POST', photoForm);
    }
    e.id ? await render() : go('explore');
  });
}
const venueForm = (v = {}) => form('v', input('name', 'Name', 'text', v.name) + input('city', 'City', 'text', v.city) +
  input('address', 'Address', 'text', v.address) + input('capacity', 'Capacity', 'number', v.capacity, 'min="1" required') +
  input('facilities', 'Facilities', 'text', v.facilities, '') + select('available', 'Availability', [['true', 'Available'], ['false', 'Unavailable']], String(v.available ?? true)),
  v.id ? 'Save venue' : 'Add venue', x => act('manager/venues' + (v.id ? '/' + v.id : ''), v.id ? 'PUT' : 'POST', x)());
const decide = (base, e) => ['approved', 'rejected'].map(s => button(s === 'approved' ? 'Approve' : 'Reject', act(`${base}/${e.id}/${s}`, 'POST'), `Mark as ${s}?`)).join('');
const adminDecide = e => button('Stop event', async () => {
  const reason = prompt('Provide a reason for rejecting this event:');
  if (reason === null) return;
  if (reason.trim().length < 3) throw Error('Enter a rejection reason of at least 3 characters.');
  await api(`admin/events/${e.id}/rejected`, 'POST', {reason: reason.trim()});
  await render();
}, 'Stop this event?');

const visitor = {
  async home() {
    return `<section class="hero"><h1>Find your next event</h1><p>Browse, book and keep your tickets in one place.</p>${link('explore', 'Explore events')}</section>
      <h2>Coming up</h2>${grid((await getEvents()).slice(0, 6), eventCard)}`;
  },
  async explore() {
    const fields = input('q', 'Search', 'text', filters.q, '') + input('city', 'City', 'text', filters.city, '') +
      select('category', 'Category', [['', 'All'], ...opts.categories.map(c => [c.id, c.name])], filters.category) +
      input('date', 'Date', 'date', filters.date, '') + input('max_price', 'Maximum price (EGP)', 'number', filters.max_price, 'min="0"');
    const rated = e => {
      const r = e.reviews || [];
      return eventCard(e) + `<p>${r.length ? `★ ${(r.reduce((sum, x) => sum + x.rating, 0) / r.length).toFixed(1)} (${r.length})` : 'No reviews yet'}</p>`;
    };
    return '<h1>Explore events</h1>' + form('search', fields, 'Search', async d => { filters = d; save(); await render(); }) + grid(await getEvents(filters), eventCard) +
      '<h2>Past events</h2>' + grid(await api('events?past=true'), rated);
  },
  async categories() {
    return '<h1>Categories</h1>' + grid(opts.categories, c => `<h3>${esc(c.name)}</h3>` + button('Show events', () => { filters = {category: c.id}; go('explore'); }));
  },
  async about() { return '<h1>About Eventk</h1><p>Eventk connects attendees, organizers and venues. This is an academic project: all payments are simulated.</p>'; },
  async event(id) {
    const e = await api('events/' + encodeURIComponent(id));
    const canBook = (!user || user.role === 'attendee') && new Date(e.starts_at) > new Date();
    const said = await api(`events/${e.id}/reviews`);
    return `<article>${eventPhoto(e) ? `<img src="${esc(eventPhoto(e))}" alt="">` : ''}${dateStamp(e.starts_at)}<h1>${esc(e.title)}</h1>
      <p>${place(e)}<br>${esc(e.venues.address)}</p><p>${esc(e.description)}</p>${e.tickets.map(t => `<p><b>${esc(t.name)}</b>: ${money(t.price)} (${t.quantity - t.sold} left)</p>`).join('')}
      ${canBook ? button('Book now', () => { if (user) return go('book/' + id); after = 'book/' + id; go('login'); }) : ''}<h2>Reviews</h2>${said.map(r => `<p>${'★'.repeat(r.rating)} ${esc(r.profiles.full_name)}: ${esc(r.comment)}</p>`).join('') || '<p>No reviews yet.</p>'}</article>`;
  },
  async login() {
    const creds = input('email', 'Email', 'email') + input('password', 'Password', 'password', '', 'required minlength="8"');
    return '<section class="auth-page"><h1>Welcome back</h1><article class="auth-card"><p>Log in to continue to your Eventk account. Administrator accounts open the full platform dashboard.</p>' + form('login', creds, 'Log in', async d => {
      token = (await api('login', 'POST', d)).token; sessionStorage.setItem('token', token); user = await api('me');
      const next = user.role === 'admin' ? 'home' : user.role === 'attendee' && after || 'home';
      after = null;
      go(next);
    }) + '</article></section>';
  },
  async register() {
    const creds = input('email', 'Email', 'email') + input('password', 'Password', 'password', '', 'required minlength="8"');
    return '<section class="auth-page"><h1>Create your account</h1><article class="auth-card"><p>Join Eventk to discover and manage events.</p>' +
      form('reg', input('full_name', 'Full name') + creds +
      select('role', 'I am an', [['attendee', 'Attendee'], ['organizer', 'Organizer'], ['venue_manager', 'Venue manager']]), 'Register', async d => {
        token = (await api('register', 'POST', d)).token;
        if (!token) throw Error('Account created, but automatic sign-in failed. Please log in.');
        sessionStorage.setItem('token', token);
        user = await api('me');
        go('home');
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
        select('ticket', 'Ticket type', open.map(t => [t.id, `${t.name}: ${money(t.price)} (${t.quantity - t.sold} left)`])) +
        input('qty', 'Quantity', 'number', 1, 'min="1" max="10" required'), 'Continue', async d => {
          cart = {event: e, ticket: find(open, d.ticket), qty: +d.qty}; go('summary');
        }) + '</article>';
    },
    async summary() {
      if (!cart) return '<h1>No booking in progress</h1>' + link('explore', 'Explore events');
      return `<h1>Step 2 of 3: booking summary</h1><article><h3>${esc(cart.event.title)}</h3><p>${esc(cart.ticket.name)} × ${cart.qty}<br><b>Total: ${money(cart.ticket.price * cart.qty)}</b></p>
        ${link('pay', 'Continue to payment')} ${link('book/' + cart.event.id, 'Change')}</article>`;
    },
    async pay() {
      if (!cart) return roles.attendee.summary();
      return '<h1>Step 3 of 3: virtual payment</h1><article><p>No real money is used. Do not enter a real card number.</p>' + form('pay',
        input('card_number', 'Credit card number', 'text', '', 'required minlength="12" maxlength="23" pattern="[0-9 ]+" inputmode="numeric" autocomplete="cc-number"'),
        'Pay now', async d => {
          await api('bookings', 'POST', {ticket_id: cart.ticket.id, qty: cart.qty, card_number: d.card_number});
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
      return `<div class="page-heading"><div><p class="eyebrow">Organizer workspace</p><h1>Dashboard</h1></div></div>
        <section class="stat-grid">
          ${statCard('Events', list.length)}
          ${statCard('Tickets sold', list.reduce((n, e) => n + e.sold, 0))}
          ${statCard('Revenue', money(list.reduce((n, e) => n + e.revenue, 0)), 'Simulated payments')}
        </section>`;
    },
    async events() { return '<h1>My events</h1>' + grid(await api('organizer/events'), e => `<h3>${esc(e.title)}</h3><p>${when(e.starts_at)}<br>${badge(e.status)}</p>${link('manage/' + e.id, 'Manage')}`); },
    async create() { return '<h1>Create event</h1>' + (opts.venues.length ? eventForm() : '<p>A venue manager must add a venue first.</p>'); },
    async manage(id) {
      const e = find(await api('organizer/events'), id), path = 'organizer/events/' + id, open = ['draft', 'rejected'].includes(e.status);
      const people = await api(path + '/attendees');
      return `<h1>${esc(e.title)}</h1><p>Event: ${badge(e.status)} Venue: ${badge(e.venue_status)}<br>Sold: ${e.sold}, revenue: ${money(e.revenue)}</p>
        ${open ? button('Submit for approval', act(path + '/submit', 'POST'), 'Submit this event?') : ''}
        <h2>Tickets</h2>${grid(e.tickets, t => `<h3>${esc(t.name)}</h3>${money(t.price)}, ${t.sold}/${t.quantity} sold`)}
        ${open ? form('t', input('name', 'Name') + input('price', 'Price (EGP)', 'number', '', 'min="0" step="0.01" required') + input('quantity', 'Quantity', 'number', '', 'min="1" required'), 'Add ticket type', d => act(path + '/tickets', 'POST', d)()) : ''}
        <h2>Attendees</h2>${grid(people, r => `<h3>${esc(r.profiles.full_name)}</h3>${esc(r.profiles.email)}<br>${r.qty} × ${esc(r.tickets.name)}`)}
        ${open ? '<h2>Edit event</h2>' + eventForm(e) : ''}`;
    }
  },
  venue_manager: {
    profile,
    async home() {
      const d = await api('manager');
      const pending = d.requests.filter(e => e.venue_status === 'pending').length;
      return `<div class="page-heading"><div><p class="eyebrow">Venue workspace</p><h1>Dashboard</h1></div></div>
        <section class="stat-grid">
          ${statCard('My venues', d.venues.length, 'Registered venues', link('venues', 'View venues'))}
          ${statCard('Pending requests', pending, 'Awaiting your review', link('requests', 'Review requests'))}
        </section>`;
    },
    async venues() { return '<h1>My venues</h1>' + grid((await api('manager')).venues, v => `<h3>${esc(v.name)}</h3><p>${esc(v.city)}, capacity ${v.capacity}</p>${link('venue/' + v.id, 'Details and availability')}`) + '<h2>Add a venue</h2>' + venueForm(); },
    async venue(id) { const v = find((await api('manager')).venues, id); return `<h1>${esc(v.name)}</h1>` + venueForm(v); },
    async requests() {
      const list = (await api('manager')).requests.filter(e => e.venue_status === 'pending' && e.status === 'pending');
      return '<h1>Booking requests</h1>' + grid(list, e => `<h3>${esc(e.title)}</h3><p>${esc(e.venues.name)}<br>${when(e.starts_at)} to ${when(e.ends_at)}</p>${decide('manager/events', e)}`);
    },
    async schedule() { return '<h1>Scheduled events</h1>' + grid((await api('manager')).requests.filter(e => e.venue_status === 'approved' && e.status === 'approved'), e => `${dateStamp(e.starts_at)}<h3>${esc(e.title)}</h3>${esc(e.venues.name)} ${badge(e.status)}`); }
  },
  admin: {
    profile,
    async home() {
      const d = await api('admin/overview'), s = d.stats;
      return `<div class="page-heading"><div><p class="eyebrow">Platform overview</p><h1>Admin dashboard</h1></div><p>Live totals from Eventk records. Payments are simulated.</p></div>
        <h2>Website details</h2><section class="stat-grid">
          ${statCard('Website', 'Eventk')}${statCard('Platform mode', 'Academic demo')}
          ${statCard('Payment mode', 'Simulated')}${statCard('Registered accounts', s.users)}
        </section>
        <h2>Accounts</h2><section class="stat-grid">
          ${statCard('Registered users', s.users)}${statCard('Attendees', s.attendees)}
          ${statCard('Organizers', s.organizers)}${statCard('Venue managers', s.venue_managers)}
        </section>
        <h2>Events</h2><section class="stat-grid">
          ${statCard('Total events', s.events)}${statCard('Pending approvals', s.pending_events)}
          ${statCard('Approved', s.approved_events)}${statCard('Rejected', s.rejected_events)}
        </section>
        <h2>Bookings & simulated payments</h2><section class="stat-grid">
          ${statCard('Total bookings', s.bookings)}${statCard('Successful payments', s.successful_payments)}
          ${statCard('Failed payments', s.failed_payments)}${statCard('Simulated revenue', money(s.virtual_revenue), 'Successful simulated payments')}
        </section>
        <h2>Recent platform activity</h2>${table(['Time', 'Activity', 'Details'], d.activity.map(a => [
          esc(when(a.created_at)), esc(a.type), esc(a.detail)
        ]), 'No activity has been recorded yet.')}
        <h2>Platform trends</h2><div class="chart-grid">
          ${chart('User registrations by month', d.registration_trends)}
          ${chart('Events by category', d.events_by_category)}
          ${chart('Events by status', d.events_by_status)}
          ${chart('Bookings by month', d.bookings_over_time)}
          ${chart('Simulated revenue by month (EGP)', d.revenue_over_time)}
          ${chart('Most popular events · tickets sold', d.popular_events)}
          ${chart('Organizer activity · events', d.organizer_activity)}
        </div>`;
    },
    async users() {
      const all = await api('admin/users'), f = adminFilters.users || {};
      const list = all.filter(u => matches(`${u.full_name} ${u.email}`, f.q) &&
        (!f.role || u.role === f.role) && (!f.active || String(u.active) === f.active));
      const fields = input('q', 'Name or email', 'search', f.q, '') +
        select('role', 'Role', [['', 'All roles'], ...['attendee', 'organizer', 'venue_manager', 'admin'].map(r => [r, r])], f.role) +
        select('active', 'Account status', [['', 'All statuses'], ['true', 'Active'], ['false', 'Deactivated']], f.active);
      return '<h1>User management</h1>' + filterForm('users', fields) +
        table(['User', 'Role', 'Account', 'Registered', 'Details & activity', 'Management'], list.map(u => {
          const activity = u.activity.length
            ? `<ul>${u.activity.map(a => `<li>${esc(when(a.created_at))}: ${esc(a.detail)}</li>`).join('')}</ul>`
            : '<p>No recent activity.</p>';
          const detail = `<details><summary>View details</summary><p>Email: ${esc(u.email)}</p><p>Registered: ${esc(when(u.created_at))}</p><p>Current role: ${esc(u.role)}</p><p>Account: ${u.active ? 'Active' : 'Deactivated'}</p><h4>Recent activity</h4>${activity}</details>`;
          const management = u.id === user.id ? '<span class="muted">Your account · protected</span>' :
            form('u' + u.id, select('role', 'Role', ['attendee', 'organizer', 'venue_manager', 'admin'].map(r => [r, r]), u.role) +
              select('active', 'Account', [['true', 'Active'], ['false', 'Deactivated']], String(u.active)), 'Save user', async x => {
                if (confirm(`Update ${u.full_name}'s role or account status?`)) await act('admin/users/' + u.id, 'PUT', x)();
              });
          return [esc(u.full_name), badge(u.role), badge(u.active ? 'active' : 'inactive'), esc(when(u.created_at)), detail, management];
        }), 'No users match these filters.');
    },
    async events() {
      const all = await api('admin/events'), f = adminFilters.events || {};
      const list = all.filter(e => matches(`${e.title} ${e.description} ${e.profiles?.full_name} ${e.profiles?.email}`, f.q) &&
        (!f.status || e.status === f.status));
      const fields = input('q', 'Search title, organizer or description', 'search', f.q, '') +
        select('status', 'Event status', [['', 'All submitted events'], ['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected']], f.status);
      return '<h1>Event control</h1><p>The administrator can stop pending or published events with a reason. Venue approval publishes events.</p>' + filterForm('events', fields) +
        table(['Event', 'Organizer', 'Schedule & venue', 'Status', 'Review & history', 'Action'], list.map(e => {
          const organizer = e.profiles || {}, venue = e.venues || {}, category = e.categories || {};
          const tickets = (e.tickets || []).map(t => `<li>${esc(t.name)} · ${money(t.price)} · ${esc(t.sold)}/${esc(t.quantity)} sold</li>`).join('');
          const detail = `<details><summary>Full event details</summary><p>${esc(e.description)}</p><p>Category: ${esc(category.name || 'Uncategorized')}</p><p>Address: ${esc(venue.address || '')}, capacity ${esc(venue.capacity ?? '')}</p><p>Venue approval: ${badge(e.venue_status)}</p><p>Submitted: ${esc(when(e.created_at))}</p>${e.rejection_reason ? `<p>Rejection reason: ${esc(e.rejection_reason)}</p>` : ''}<h4>Ticket types</h4><ul>${tickets || '<li>No ticket types recorded.</li>'}</ul><p class="muted">Status history is not stored by the current database schema.</p></details>`;
          let action = '<span class="muted">No moderation action</span>';
          if (e.status === 'pending') action = adminDecide(e);
          else if (e.status === 'rejected') action = '<span class="muted">Stopped by administrator</span>';
          else if (e.status === 'approved') action = button('Stop event', async () => {
            const reason = prompt('Provide a reason for rejecting this event:');
            if (reason === null) return;
            if (reason.trim().length < 3) throw Error('Enter a rejection reason of at least 3 characters.');
            await api(`admin/events/${e.id}`, 'PUT', {status: 'rejected', reason: reason.trim()});
            await render();
          }, 'Stop this event and provide a reason?');
          return [esc(e.title), `${esc(organizer.full_name || 'Unknown organizer')}<br>${esc(organizer.email || '')}`,
            `${esc(when(e.starts_at))}<br>${esc(venue.name || 'Unknown venue')} · ${esc(venue.city || '')}`,
            `${badge(e.status)}<br>${badge(e.venue_status)}`, detail, action];
        }), 'No events match these filters.');
    }
  }
};

const menus = {
  visitor: {explore: 'Explore', about: 'About', login: 'Log in', register: 'Create account'},
  attendee: {home: 'Home', explore: 'Explore events', bookings: 'My bookings', tickets: 'My tickets', profile: 'My profile'},
  organizer: {home: 'Dashboard', events: 'My events', create: 'Create event', profile: 'Profile'},
  venue_manager: {home: 'Dashboard', venues: 'My venues', requests: 'Booking requests', schedule: 'Scheduled events', profile: 'Profile'},
  admin: {home: 'Dashboard', users: 'Users', events: 'Events', profile: 'Profile'}
};
const row = (title, body) => `<h3>${esc(title)}</h3>${body}`;
const reviewCard = r => row(r.events.title, `${'★'.repeat(r.rating)} by ${esc(r.profiles.full_name)}<p>${esc(r.comment)}</p>`);
const notifications = async () => '<h1>Notifications</h1>' + button('Mark all as read', act('notifications/read', 'POST')) +
  grid(await api('notifications'), n => `<p>${n.read ? '' : badge('new')} ${esc(n.message)}</p><small>${when(n.created_at)}</small>`);
const profileCard = () => `<h1>My profile</h1><article><p>${esc(user.email)} ${badge(user.role)}</p>` +
  form('profile', input('full_name', 'Full name', 'text', user.full_name), 'Save name',
    async d => { await api('profile', 'PUT', d); user = await api('me'); await render(); }) + '</article>';
const account = async () => {
  let mine = [], complaintEvents = [], complaintsError = '', eventsError = '';
  try { mine = await api('complaints'); } catch (e) { complaintsError = e.message; }
  try { complaintEvents = await api('complaint-events'); } catch (e) { eventsError = e.message; }
  return profileCard() + '<h2>Complaints</h2>' +
    (complaintsError ? `<p class="err">Could not load complaints: ${esc(complaintsError)}</p>` :
      grid(mine, c => row(c.subject, `${badge(c.status)}<p>${esc(c.message)}</p><p>Event: ${esc(c.events?.title || 'Not specified')}</p><p>${esc(c.response || '')}</p>`))) +
    (eventsError ? `<p class="err">Could not load event choices: ${esc(eventsError)}</p>` : '') +
    form('complain', input('subject', 'Subject') + input('message', 'What happened?') +
      select('event_id', 'Related event (optional)', [['', 'Not related to an event'], ...complaintEvents.map(e => [e.id, e.title])]),
      'Send complaint', async d => {
        d.event_id = d.event_id ? Number(d.event_id) : null;
        await act('complaints', 'POST', d)();
      });
};
for (const r in roles) Object.assign(roles[r], {notifications, profile: account});
roles.admin.profile = async () => profileCard();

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
    return '<h1>Finance and expenses</h1>' + grid(await finances(), e => row(e.title, `<p>Revenue ${money(e.revenue)}, spent ${money(e.spent)}, profit ${money(e.revenue - e.spent)}<br>Budget left ${money(e.budget - e.spent)}</p>
      ${e.expenses.map(x => `<p>${esc(x.label)}: ${money(x.amount)}</p>`).join('')}` +
      form('b' + e.id, input('budget', 'Budget (EGP)', 'number', e.budget, 'min="0" step="0.01" required'), 'Save budget', d => act(`organizer/events/${e.id}/budget`, 'PUT', d)()) +
      form('x' + e.id, input('label', 'Expense') + input('amount', 'Amount (EGP)', 'number', '', 'min="0.01" step="0.01" required'), 'Add expense', d => act(`organizer/events/${e.id}/expenses`, 'POST', d)())));
  },
  async analytics() {
    const data = await finances();
    return '<h1>Analytics</h1><div class="chart-grid">' +
      chart('Tickets sold', data.map(e => [e.title, e.sold])) +
      chart('Revenue (EGP)', data.map(e => [e.title, e.revenue])) + '</div>';
  },
  async reviews() { return '<h1>Reviews</h1>' + grid((await api('reviews')).reviews, reviewCard); }
});

roles.venue_manager.calendar = async () => {
  const d = await api('manager');
  return '<h1>Availability calendar</h1>' + grid(d.venues, v => row(v.name, `${badge(v.available ? 'approved' : 'rejected').replace(/>\w+</, v.available ? '>available<' : '>unavailable<')}` +
    d.requests.filter(e => e.venue_id === v.id && e.venue_status === 'approved' && e.status === 'approved').map(e => `<p>${when(e.starts_at)} to ${when(e.ends_at)}: ${esc(e.title)}</p>`).join('') + link('venue/' + v.id, 'Change availability')));
};

const records = () => api('admin/records');
const paymentFor = booking => Array.isArray(booking.payments) ? booking.payments[0] : booking.payments;
Object.assign(roles.admin, {
  async categories() { return '<h1>Categories</h1>' + form('cat', input('name', 'New category'), 'Add category', d => act('admin/categories', 'POST', d)()) + grid(opts.categories, c => row(c.name, '')); },
  async venues() {
    const [data, events] = await Promise.all([records(), api('admin/events')]), f = adminFilters.venues || {};
    const list = data.venues.filter(v => matches(`${v.name} ${v.city} ${v.address} ${v.profiles?.full_name} ${v.profiles?.email}`, f.q) &&
      (!f.available || String(v.available) === f.available));
    const fields = input('q', 'Search venue or manager', 'search', f.q, '') +
      select('available', 'Availability', [['', 'All venues'], ['true', 'Available'], ['false', 'Unavailable']], f.available);
    return '<h1>Venue management</h1><p>Venue approval is represented through event-level venue requests in the current workflow.</p>' +
      filterForm('venues', fields) + table(['Venue', 'Manager', 'Capacity & facilities', 'Availability', 'Registration & activity'], list.map(v => {
        const related = events.filter(e => e.venue_id === v.id);
        const activity = related.length ? `<ul>${related.map(e => `<li>${esc(e.title)} · ${badge(e.venue_status)} · ${esc(when(e.created_at))}</li>`).join('')}</ul>` : '<p>No event requests.</p>';
        return [`${esc(v.name)}<br>${esc(v.address)}, ${esc(v.city)}`,
          `${esc(v.profiles?.full_name || 'Unknown manager')}<br>${esc(v.profiles?.email || '')}`,
          `${esc(v.capacity)} seats<br>${esc(v.facilities || 'No facilities listed')}`,
          badge(v.available ? 'available' : 'unavailable'),
          `<details><summary>View activity</summary><p>Registered ${esc(when(v.created_at))}</p>${activity}</details>`];
      }), 'No venues match these filters.');
  },
  async bookings() {
    const data = (await records()).bookings, f = adminFilters.bookings || {};
    const list = data.filter(b => matches(`${b.profiles?.full_name} ${b.profiles?.email} ${b.tickets?.events?.title} ${b.tickets?.name}`, f.q) &&
      (!f.status || b.status === f.status));
    const fields = input('q', 'Search attendee, event or ticket', 'search', f.q, '') +
      select('status', 'Booking status', [['', 'All statuses'], ['confirmed', 'Confirmed'], ['failed', 'Failed']], f.status);
    return '<h1>Booking monitoring</h1>' + filterForm('bookings', fields) +
      table(['Event & ticket', 'Attendee', 'Quantity', 'Booking status', 'Simulated payment', 'Booked'], list.map(b => {
        const payment = paymentFor(b);
        return [`${esc(b.tickets?.events?.title || 'Unknown event')}<br>${esc(b.tickets?.name || 'Unknown ticket')}`,
          `${esc(b.profiles?.full_name || 'Unknown attendee')}<br>${esc(b.profiles?.email || '')}`,
          esc(b.qty), badge(b.status),
          payment ? `${badge(payment.status)}<br>${money(payment.amount)} (simulated)` : '<span class="muted">No payment record</span>',
          esc(when(b.created_at))];
      }), 'No bookings match these filters.');
  },
  async payments() {
    const data = (await records()).bookings, f = adminFilters.payments || {};
    const list = data.filter(b => {
      const payment = paymentFor(b);
      return matches(`${b.profiles?.full_name} ${b.profiles?.email} ${b.tickets?.events?.title}`, f.q) &&
        (!f.status || payment?.status === f.status);
    });
    const fields = input('q', 'Search attendee or event', 'search', f.q, '') +
      select('status', 'Payment status', [['', 'All statuses'], ['success', 'Successful'], ['failed', 'Failed']], f.status);
    return '<h1>Simulated payment monitoring</h1><p>No real payment provider or financial details are connected.</p>' + filterForm('payments', fields) +
      table(['Event', 'Attendee', 'Amount', 'Payment status', 'Booking status', 'Date'], list.map(b => {
        const payment = paymentFor(b);
        return [esc(b.tickets?.events?.title || 'Unknown event'),
          `${esc(b.profiles?.full_name || 'Unknown attendee')}<br>${esc(b.profiles?.email || '')}`,
          payment ? money(payment.amount) : '—', payment ? badge(payment.status) : '<span class="muted">No payment record</span>',
          badge(b.status), esc(when(payment?.created_at || b.created_at))];
      }), 'No payments match these filters.');
  },
  async complaints() {
    const data = await api('admin/complaints'), f = adminFilters.complaints || {};
    const list = data.filter(c => matches(`${c.subject} ${c.message} ${c.profiles?.full_name} ${c.profiles?.email} ${c.events?.title}`, f.q) &&
      (!f.status || c.status === f.status));
    const fields = input('q', 'Search complaint, user or event', 'search', f.q, '') +
      select('status', 'Status', [['', 'All complaints'], ['open', 'Unresolved'], ['resolved', 'Resolved']], f.status);
    return '<h1>Complaints management</h1>' + filterForm('complaints', fields) +
      table(['Complaint', 'Reporter & related event', 'Status', 'Submitted', 'Details & response', 'Resolution'], list.map(c => {
        const details = `<details><summary>View complaint</summary><p>${esc(c.message)}</p><p>Related event: ${esc(c.events?.title || 'Not specified')}</p><p>Administrative response: ${esc(c.response || 'No response yet')}</p></details>`;
        const resolution = form('c' + c.id,
          `<label>Administrative response<br><textarea name="response" required minlength="2" maxlength="2000">${esc(c.response || '')}</textarea></label>` +
          select('status', 'Status', [['open', 'Unresolved'], ['resolved', 'Resolved']], c.status),
          'Save resolution', async d => {
            if (confirm(`Save this complaint as ${d.status}?`)) await act('admin/complaints/' + c.id, 'PUT', d)();
          });
        return [esc(c.subject), `${esc(c.profiles?.full_name || 'Unknown user')}<br>${esc(c.profiles?.email || '')}`,
          badge(c.status), esc(when(c.created_at)), details, resolution];
      }), 'No complaints match these filters.');
  },
  async reviews() { return '<h1>Reviews</h1>' + grid((await api('reviews')).reviews, r => reviewCard(r) + button('Delete review', act('admin/reviews/' + r.id, 'DELETE'), 'Delete this review?')); },
  async reports() {
    const d = await api('admin/overview');
    return '<h1>Platform analytics</h1><p>Trends are calculated from registered users, submitted events, bookings and simulated payments.</p>' +
      `<div class="chart-grid">
        ${chart('User registrations by month', d.registration_trends)}
        ${chart('Events by category', d.events_by_category)}
        ${chart('Events by status', d.events_by_status)}
        ${chart('Bookings over time', d.bookings_over_time)}
        ${chart('Simulated revenue over time (EGP)', d.revenue_over_time)}
        ${chart('Most popular events · tickets sold', d.popular_events)}
        ${chart('Organizer activity · events', d.organizer_activity)}
      </div>`;
  }
});

Object.assign(menus.attendee, {reviews: 'My reviews', notifications: 'Notifications'});
menus.organizer = {home: 'Dashboard', events: 'My events', create: 'Create event', tickets: 'Tickets', attendees: 'Attendees', requests: 'Venue requests', finance: 'Finance', analytics: 'Analytics', reviews: 'Reviews', notifications: 'Notifications', profile: 'Profile'};
menus.venue_manager = {home: 'Dashboard', venues: 'My venues', requests: 'Booking requests', calendar: 'Availability', schedule: 'Scheduled events', notifications: 'Notifications', profile: 'Profile'};
menus.admin = {home: 'Dashboard', users: 'Users', events: 'Events', bookings: 'Bookings', payments: 'Payments', venues: 'Venues', complaints: 'Complaints', reports: 'Analytics', categories: 'Categories', reviews: 'Reviews', notifications: 'Notifications', profile: 'Profile'};

const logout = () => { token = user = cart = after = null; sessionStorage.removeItem('token'); sessionStorage.removeItem('state'); };

const bellIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/></svg>';
async function showUnread() {
  try {
    const count = (await api('notifications')).filter(n => !n.read).length, bell = $('#nav .bell');
    if (!bell || !count) return;
    bell.querySelector('b')?.remove();
    bell.insertAdjacentHTML('beforeend', `<b>${count > 9 ? '9+' : count}</b>`);
    bell.setAttribute('aria-label', `Notifications, ${count} unread`);
  } catch { /* the bell still works without a count */ }
}

async function render() {
  const n = ++seq, who = user?.role || 'visitor', pages = user ? roles[who] : visitor;
  let name = location.pathname.split('/').pop().replace('.html', '');
  if (name === 'index') name = 'home';
  const id = new URLSearchParams(location.search).get('id');
  if (!Object.hasOwn(pages, name)) name = 'home';
  forms = {}; acts = {};
  document.body.classList.toggle('admin-mode', who === 'admin');
  document.body.classList.toggle('visitor-home', who === 'visitor' && name === 'home');
  $('#nav').innerHTML = Object.entries(menus[who])
    .filter(([h]) => !(who === 'visitor' && name === 'login' && h === 'register'))
    .map(([h, t]) => h === 'notifications'
      ? `<a class="bell" href="${url(h)}" title="${t}" aria-label="${t}" ${h === name ? 'aria-current="page"' : ''}>${bellIcon}</a>`
      : `<a href="${url(h)}" ${h === name ? 'aria-current="page"' : ''}>${t}</a>`).join('') +
    (user ? button('Log out', () => { logout(); go('home'); }) : '');
  if (user) showUnread();
  $('#main').innerHTML = '<p class="empty-state" role="status">Loading page…</p>';
  try {
    opts = await api('options');
    if (n !== seq) return;
    const html = await pages[name](id);
    if (n !== seq) return;
    $('#main').innerHTML = html;
  } catch (e) {
    if (n !== seq) return;
    $('#main').innerHTML = `<section class="page-error"><h1>Page unavailable</h1><p>${esc(e.message)}</p>${button('Retry', render)}</section>`;
    throw e;
  }
}
document.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, b = e.submitter;
  const data = f.querySelector('input[type="file"]') ? new FormData(f) : Object.fromEntries(new FormData(f));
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
