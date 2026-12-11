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
const grid = (list, card) => list.length ? `<div class="grid">${list.map(x => `<article>${card(x)}</article>`).join('')}</div>` : '<p>Nothing here yet.</p>';
const when = d => new Date(d).toLocaleString();
const local = d => d ? new Date(new Date(d) - new Date(d).getTimezoneOffset() * 6e4).toISOString().slice(0, 16) : '';
const act = (path, method, body) => async () => { await api(path, method, body); await render(); };

const eventCard = e => `${e.image_url ? `<img src="${esc(e.image_url)}" alt="">` : ''}<h3>${esc(e.title)}</h3>
<p>${esc(e.categories.name)}, ${when(e.starts_at)}<br>${esc(e.venues.name)}, ${esc(e.venues.address)}, ${esc(e.venues.city)}</p>
<details><summary>Details and tickets</summary><p>${esc(e.description)}</p>${e.tickets.map(t => {
  const left = t.quantity - t.sold, head = `<b>${esc(t.name)}</b>: ${t.price} (${left} left)`;
  if (user?.role !== 'attendee') return `<p>${head}</p>`;
  if (!left) return `<p>${head}, sold out</p>`;
  return head + form('book' + t.id, input('qty', 'Quantity', 'number', 1, `min="1" max="${Math.min(10, left)}" required`) +
    select('success', 'Simulated payment result', [['true', 'Success'], ['false', 'Failure']]), 'Pay (simulation)', async d => {
      if (!confirm('Run this virtual payment? No real money is used.')) return;
      const ok = d.success === 'true';
      await api('bookings', 'POST', {ticket_id: t.id, qty: +d.qty, success: ok});
      await render();
      if (!ok) throw Error('Payment failed (simulated). No tickets were booked.');
    });
}).join('')}</details>${user ? '' : '<p>Log in as an attendee to book.</p>'}`;

async function browse(query = {}) {
  const list = await api('events?' + new URLSearchParams(Object.entries(query).filter(x => x[1])));
  const filters = input('q', 'Search', 'text', query.q, '') + input('city', 'City', 'text', query.city, '') +
    select('category', 'Category', [['', 'All'], ...opts.categories.map(c => [c.id, c.name])], query.category) +
    input('date', 'Date', 'date', query.date, '') + input('max_price', 'Maximum price', 'number', query.max_price, 'min="0"');
  return `<h2>Upcoming events</h2>${form('search', filters, 'Search', d => render(d))}${grid(list, eventCard)}`;
}

function eventForm(e = {}) {
  const fields = input('title', 'Title', 'text', e.title) +
    `<label>Description<br><textarea name="description" required minlength="10">${esc(e.description)}</textarea></label>` +
    select('category_id', 'Category', opts.categories.map(c => [c.id, c.name]), e.category_id) +
    select('venue_id', 'Venue', opts.venues.map(v => [v.id, `${v.name}, ${v.city} (${v.capacity})`]), e.venue_id) +
    input('starts_at', 'Starts', 'datetime-local', local(e.starts_at)) + input('ends_at', 'Ends', 'datetime-local', local(e.ends_at)) +
    input('image_url', 'Image link (https)', 'url', e.image_url, '');
  return form('ev' + (e.id || 'new'), fields, e.id ? 'Save changes' : 'Create draft', async d => {
    d.starts_at = new Date(d.starts_at).toISOString(); d.ends_at = new Date(d.ends_at).toISOString();
    await api('organizer/events' + (e.id ? '/' + e.id : ''), e.id ? 'PUT' : 'POST', d); await render();
  });
}

const pages = {
  async attendee(q) {
    const mine = await api('bookings');
    return await browse(q) + '<h2>My tickets and booking history</h2>' + grid(mine, b => `<h3>${esc(b.tickets.events.title)}</h3>
      <p>${when(b.tickets.events.starts_at)}<br>${esc(b.tickets.events.venues.name)}<br>${esc(b.tickets.name)} × ${b.qty}, total ${b.amount}: <b>${b.status}</b></p>
      ${b.digital_tickets.map(t => `<p>Ticket code <code>${t.code}</code></p>`).join('')}`);
  },
  async organizer() {
    const list = await api('organizer/events');
    return '<h2>My events</h2>' + grid(list, e => {
      const path = 'organizer/events/' + e.id, open = ['draft', 'rejected'].includes(e.status);
      return `<h3>${esc(e.title)}</h3><p>${when(e.starts_at)}, ${esc(e.venues.name)}<br>Status: <b>${e.status}</b> (venue: ${e.venue_status})<br>
      Sold: ${e.sold}, revenue: ${e.revenue}</p>${e.tickets.map(t => `<p>${esc(t.name)}: ${t.price}, ${t.sold}/${t.quantity} sold</p>`).join('')}
      ${button('View attendees', async () => {
        const rows = await api(path + '/attendees');
        $('#att' + e.id).innerHTML = rows.map(r => `<p>${esc(r.profiles.full_name)} (${esc(r.profiles.email)}): ${r.qty} × ${esc(r.tickets.name)}</p>`).join('') || '<p>No attendees yet.</p>';
      })}<div id="att${e.id}"></div>${open ? button('Submit for approval', act(path + '/submit', 'POST'), 'Submit this event?') +
        '<details><summary>Add ticket type</summary>' + form('t' + e.id, input('name', 'Name') + input('price', 'Price', 'number', '', 'min="0" step="0.01" required') +
        input('quantity', 'Quantity', 'number', '', 'min="1" required'), 'Add ticket type', d => act(path + '/tickets', 'POST', d)()) +
        '</details><details><summary>Edit event</summary>' + eventForm(e) + '</details>' : ''}`;
    }) + '<h2>New event</h2>' + (opts.venues.length ? eventForm() : '<p>A venue manager must add a venue first.</p>');
  },
  async venue_manager() {
    const d = await api('manager');
    const venueForm = (v = {}) => form('v' + (v.id || 'new'), input('name', 'Name', 'text', v.name) + input('city', 'City', 'text', v.city) +
      input('address', 'Address', 'text', v.address) + input('capacity', 'Capacity', 'number', v.capacity, 'min="1" required') +
      input('facilities', 'Facilities', 'text', v.facilities, '') + select('available', 'Availability', [['true', 'Available'], ['false', 'Unavailable']], String(v.available ?? true)),
      v.id ? 'Save venue' : 'Add venue', x => act('manager/venues' + (v.id ? '/' + v.id : ''), v.id ? 'PUT' : 'POST', x)());
    return '<h2>Booking requests and schedule</h2>' + grid(d.requests, e => `<h3>${esc(e.title)}</h3><p>${esc(e.venues.name)}<br>${when(e.starts_at)} to ${when(e.ends_at)}<br>Venue: <b>${e.venue_status}</b>, event: ${e.status}</p>` +
      (e.status === 'pending' && e.venue_status === 'pending' ? ['approved', 'rejected'].map(s => button(s === 'approved' ? 'Approve' : 'Reject', act(`manager/events/${e.id}/${s}`, 'POST'), `Mark as ${s}?`)).join('') : '')) +
      '<h2>My venues</h2>' + grid(d.venues, v => `<h3>${esc(v.name)}</h3>${venueForm(v)}`) + '<h2>Add a venue</h2>' + venueForm();
  },
  async admin() {
    const d = await api('admin');
    return '<h2>Platform statistics</h2>' + grid(Object.entries(d.stats), ([k, v]) => `<h3>${v}</h3>${k}`) +
      '<h2>Submitted and published events</h2>' + grid(d.events, e => `<h3>${esc(e.title)}</h3><p>${esc(e.description)}<br>${esc(e.venues.name)}, ${when(e.starts_at)}<br>${e.status} (venue: ${e.venue_status})</p>` +
        (e.status === 'pending' ? ['approved', 'rejected'].map(s => button(s === 'approved' ? 'Approve' : 'Reject', act(`admin/events/${e.id}/${s}`, 'POST'), `Mark as ${s}?`)).join('') : '')) +
      '<h2>Users</h2>' + grid(d.users, u => `<h3>${esc(u.full_name)}</h3><p>${esc(u.email)}</p>` + (u.id === user.id ? 'Your account' :
        form('u' + u.id, select('role', 'Role', ['attendee', 'organizer', 'venue_manager', 'admin'].map(r => [r, r]), u.role) +
        select('active', 'Account', [['true', 'Active'], ['false', 'Disabled']], String(u.active)), 'Save user',
        async x => { if (confirm('Change this account?')) await act('admin/users/' + u.id, 'PUT', x)(); })));
  }
};

const logout = () => { token = user = null; sessionStorage.removeItem('token'); };
async function render(q) {
  forms = {}; acts = {};
  opts = await api('options');
  $('#nav').innerHTML = user ? `<span style="color:white">${esc(user.full_name)}</span>` + button('Log out', async () => { logout(); await render(); }) : '';
  if (user) { $('#main').innerHTML = await pages[user.role](q); return; }
  const creds = input('email', 'Email', 'email') + input('password', 'Password', 'password', '', 'required minlength="8"');
  $('#main').innerHTML = '<div class="grid"><article><h2>Log in</h2>' + form('login', creds, 'Log in', async d => {
    token = (await api('login', 'POST', d)).token; sessionStorage.setItem('token', token);
    user = await api('me'); await render();
  }) + '</article><article><h2>Create account</h2>' + form('reg', input('full_name', 'Full name') + creds +
    select('role', 'I am an', [['attendee', 'Attendee'], ['organizer', 'Organizer'], ['venue_manager', 'Venue manager']]), 'Register', async d => {
      await api('register', 'POST', d); $('[data-id=reg]').reset(); alert('Account created. Confirm your email if asked, then log in.');
    }) + '</article></div>' + await browse(q);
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
$('#home').onclick = e => { e.preventDefault(); run(() => render()); };
run(async () => {
  if (token) try { user = await api('me'); } catch { logout(); }
  await render();
});
