// FreshStart Crew app (/crew/). One page, hash routes: #/ (jobs) and #/job/<visitId>.
// API shapes: docs/app-spec.md ("Crew API").
// GPS is shared only while one of my visits is "on_the_way"; the server is the judge
// (tracking:false stops the watch immediately).
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

type Pos = { lat: number; lng: number };
type Job = {
  visitId: number; ref: string; date: string; time: string; stage: string; stageLabel: string; service: string;
  customerName: string; customerMobile: string; onsiteName: string; onsiteMobile: string;
  address: string; landmark: string; barangay: string; destination: Pos | null;
  access: string; parking: string; pets: string; someoneHome: string; utilities: string; buildingRules: string;
  focus: string; avoid: string; instructions: string; haul?: string; photos?: string[];
  team: { id: number; name: string }[]; trackingByMe: boolean; balanceDue: number;
};

const TOKEN_KEY = 'fs-crew-token';
const CREW_KEY = 'fs-crew-me';
const PRIVACY_KEY = 'fs-crew-privacy-ok';
const SEND_EVERY_MS = 8000;
const SEND_IF_MOVED_M = 30;
const FAR_FROM_PIN_M = 150;

const STEPS = [
  { stage: 'on_the_way', short: 'On the way' },
  { stage: 'arrived', short: 'Arrived' },
  { stage: 'in_progress', short: 'Cleaning' },
  { stage: 'done', short: 'Done' },
];
const NEXT: Record<string, { stage: string; label: string; tl: string }> = {
  scheduled: { stage: 'on_the_way', label: 'I’m on the way', tl: 'Papunta na ako' },
  on_the_way: { stage: 'arrived', label: 'I’ve arrived', tl: 'Nandito na ako' },
  arrived: { stage: 'in_progress', label: 'Start cleaning', tl: 'Simulan na ang linis' },
  in_progress: { stage: 'done', label: 'Job done', tl: 'Tapos na' },
};
const STAGE_LABEL: Record<string, string> = {
  scheduled: 'Scheduled', on_the_way: 'On the way', arrived: 'Arrived', in_progress: 'Cleaning', done: 'Done', cancelled: 'Cancelled',
};

// ---------- small helpers ----------
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const peso = (n: number) => '₱' + Math.round(n).toLocaleString('en-PH');
const manilaDate = (offsetDays = 0) => new Date(Date.now() + 8 * 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10);
const fmtTime = (t: string) => { if (!t) return '—'; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}`; };
const ampm = (t: string) => (t ? (Number(t.split(':')[0]) < 12 ? 'AM' : 'PM') : '');
const fmtDay = (d: string) => {
  if (d === manilaDate()) return 'Today';
  if (d === manilaDate(1)) return 'Tomorrow';
  if (d === manilaDate(-1)) return 'Yesterday';
  return new Date(d + 'T00:00:00Z').toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
};
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
function intlMobile(m: string) {
  const d = (m || '').replace(/[^\d+]/g, '');
  if (/^09\d{9}$/.test(d)) return '+63' + d.slice(1);
  if (/^639\d{9}$/.test(d)) return '+' + d;
  return d;
}
function metres(a: Pos, b: Pos) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const ls = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} },
  del: (k: string) => { try { localStorage.removeItem(k); } catch {} },
};

const ICON = {
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  call: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
  sms: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18.5V6.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8z"/></svg>',
  viber: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c5 0 8 2.5 8 8s-3 8-8 8c-1 0-2-.1-3-.4L5 20l1-3.5C4.7 15 4 13.2 4 11c0-5.5 3-8 8-8z"/><path d="M9.5 8.5c.3 2.6 2.4 4.8 5 5.2"/></svg>',
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>',
  out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4M6 12h10"/></svg>',
};

// ---------- state ----------
let root: HTMLElement;
let officePhone = '';
let officeDisplay = '';
let token = ls.get(TOKEN_KEY) || '';
let me: { id: number; name: string } | null = (() => { try { return JSON.parse(ls.get(CREW_KEY) || 'null'); } catch { return null; } })();
let jobs: Job[] = [];
let loadedAt = 0;
let loadError = '';
let refreshTimer: number | undefined;
let map: L.Map | null = null;
let myMarker: L.Marker | null = null;
let lastFix: (Pos & { accuracy: number; at: number }) | null = null;
let gpsDenied = false;
let busy = false;

// ---------- API ----------
class AuthError extends Error {}
async function api(path: string, opts: { method?: string; body?: unknown } = {}) {
  const res = await fetch(path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/crew/login') throw new AuthError('Please sign in again.');
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Check your internet and try again.');
  return data;
}

function signOut(message = '') {
  const t = token;
  tracker.stop();
  token = ''; me = null; jobs = [];
  ls.del(TOKEN_KEY); ls.del(CREW_KEY);
  if (t) fetch('/api/crew/logout', { method: 'POST', headers: { authorization: `Bearer ${t}` } }).catch(() => {});
  location.hash = '#/';
  renderSignIn(message);
}

async function loadJobs(quiet = false) {
  try {
    const data = await api('/api/crew/jobs');
    jobs = data.jobs || [];
    if (data.crew) { me = data.crew; ls.set(CREW_KEY, JSON.stringify(me)); }
    loadedAt = Date.now(); loadError = '';
  } catch (e) {
    if (e instanceof AuthError) return signOut('Your sign-in expired. Please sign in again.');
    loadError = (e as Error).message;
    if (!quiet) toast(loadError);
  }
  syncTracking();
  route();
}

// ---------- GPS tracking ----------
const tracker = (() => {
  let watchId: number | null = null;
  let visitId: number | null = null;
  let lastSent: (Pos & { at: number }) | null = null;
  let sentAt = 0;
  let sending = false;
  let wake: any = null;
  let status: 'off' | 'waiting' | 'ok' | 'error' = 'off';
  let error = '';

  async function lock() {
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wake) { wake = await (navigator as any).wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch {}
  }
  document.addEventListener('visibilitychange', () => { if (watchId !== null && document.visibilityState === 'visible') lock(); });

  async function send(p: GeolocationPosition) {
    const fix = { lat: p.coords.latitude, lng: p.coords.longitude };
    const now = Date.now();
    const moved = lastSent ? metres(lastSent, fix) : Infinity;
    if (sending || (now - sentAt < SEND_EVERY_MS && moved < SEND_IF_MOVED_M)) return;
    if (now - sentAt < 4000) return; // server ignores posts closer than 4 s anyway
    sending = true;
    try {
      const r = await api('/api/crew/location', { body: { ...fix, accuracy: p.coords.accuracy, heading: p.coords.heading, speed: p.coords.speed } });
      if (!r.tracking) { stop(); await loadJobs(true); return; }
      lastSent = { ...fix, at: now }; sentAt = now; status = 'ok'; error = '';
    } catch (e) {
      if (e instanceof AuthError) return signOut('Your sign-in expired. Please sign in again.');
      status = 'error'; error = 'No internet. Still trying…';
    } finally { sending = false; banner(); }
  }

  function start(id: number) {
    if (watchId !== null && visitId === id) return;
    stop();
    visitId = id;
    if (!('geolocation' in navigator)) { status = 'error'; error = 'This phone can’t share location.'; banner(); return; }
    status = 'waiting'; error = ''; banner();
    lock();
    watchId = navigator.geolocation.watchPosition(
      (p) => {
        gpsDenied = false;
        lastFix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() };
        moveMe();
        send(p);
        banner();
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) { gpsDenied = true; status = 'error'; error = 'Location is blocked on this phone.'; route(); }
        else { status = 'error'; error = 'Looking for GPS signal…'; }
        banner();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 },
    );
  }
  function stop() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null; visitId = null; status = 'off'; lastSent = null; sentAt = 0;
    if (wake) { wake.release().catch(() => {}); wake = null; }
    banner();
  }
  return { start, stop, get active() { return watchId !== null; }, get visitId() { return visitId; }, get status() { return status; }, get error() { return error; }, get sentAt() { return sentAt; } };
})();

function syncTracking() {
  const j = jobs.find((x) => x.stage === 'on_the_way' && x.trackingByMe);
  if (j) tracker.start(j.visitId); else tracker.stop();
}

function bannerHtml() {
  if (!tracker.active) return '';
  const bad = tracker.status === 'error';
  const acc = lastFix ? ` · GPS ±${Math.round(lastFix.accuracy)} m` : '';
  const sent = tracker.sentAt ? `Last sent ${clock(tracker.sentAt)}${acc}` : bad ? tracker.error : `Waiting for GPS…${acc}`;
  return `<div class="dot" aria-hidden="true"></div><div><b>Sharing your location with the customer</b>${esc(bad && tracker.sentAt ? tracker.error : sent)}<small>Keep this app open while travelling.</small></div>`;
}
function banner() {
  const el = document.getElementById('share');
  if (!el) return;
  el.hidden = !tracker.active;
  el.className = 'share' + (tracker.status === 'error' ? ' bad' : '');
  el.innerHTML = bannerHtml();
}

// ---------- UI pieces ----------
function toast(msg: string) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast' + (location.hash.startsWith('#/job/') ? '' : ' list-toast');
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3500);
}
function sheet(html: string): HTMLElement {
  closeSheet();
  const s = document.createElement('div');
  s.className = 'scrim';
  s.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
  s.addEventListener('click', (e) => { if (e.target === s) closeSheet(); });
  document.body.appendChild(s);
  (s.querySelector('button') as HTMLElement | null)?.focus();
  return s;
}
function closeSheet() { document.querySelector('.scrim')?.remove(); }

function destroyMap() { if (map) { map.stop(); map.remove(); map = null; myMarker = null; } }
function moveMe() {
  if (!map || !lastFix) return;
  const ll: L.LatLngExpression = [lastFix.lat, lastFix.lng];
  if (myMarker) myMarker.setLatLng(ll);
  else myMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="mk-me"></div>', iconSize: [22, 22], iconAnchor: [11, 11] }), title: 'You' }).addTo(map);
}

// ---------- screens ----------
function renderSignIn(message = '') {
  destroyMap();
  root.innerHTML = `<div class="signin">
    <div class="brand"><img src="/icons/icon-192.png?v=2" width="56" height="56" alt=""><div><h1>FreshStart Crew</h1><p>Your jobs for today</p></div></div>
    <form id="login" novalidate>
      ${message ? `<p class="err" role="alert">${esc(message)}</p>` : ''}
      <label class="field"><span>Mobile number</span><input name="mobile" type="tel" inputmode="numeric" autocomplete="tel" placeholder="0917 123 4567" maxlength="16" required></label>
      <label class="field"><span>PIN</span><input class="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="current-password" maxlength="6" placeholder="••••" required></label>
      <button class="btn btn-go" type="submit">Sign in</button>
    </form>
    <p class="help">Forgot your PIN? Ask the office to reset it${officeDisplay ? `: <a href="tel:${esc(officePhone)}">${esc(officeDisplay)}</a>` : ''}.</p>
  </div>`;
  const f = root.querySelector('#login') as HTMLFormElement;
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mobile = (f.mobile as HTMLInputElement).value.replace(/[\s-]/g, '');
    const pin = (f.pin as HTMLInputElement).value.trim();
    if (!/^(\+?63|0)9\d{9}$/.test(mobile)) return renderSignInError(f, 'Enter your mobile number, for example 0917 123 4567.');
    if (!/^\d{4,6}$/.test(pin)) return renderSignInError(f, 'Enter your 4 to 6 digit PIN.');
    const b = f.querySelector('button')!; b.disabled = true; b.textContent = 'Signing in…';
    try {
      const r = await api('/api/crew/login', { body: { mobile, pin } });
      token = r.token; me = r.crew;
      ls.set(TOKEN_KEY, token); ls.set(CREW_KEY, JSON.stringify(me));
      location.hash = '#/';
      renderList();
      loadJobs();
    } catch (err) {
      b.disabled = false; b.textContent = 'Sign in';
      renderSignInError(f, (err as Error).message);
    }
  });
}
function renderSignInError(f: HTMLFormElement, msg: string) {
  f.querySelector('.err')?.remove();
  f.insertAdjacentHTML('afterbegin', `<p class="err" role="alert">${esc(msg)}</p>`);
}

function shell(bar: string, body: string, mainClass = '') {
  root.innerHTML = `<header class="bar">${bar}</header><div id="share" class="share" hidden></div><main class="${mainClass}">${body}</main>`;
  banner();
}

function renderList() {
  destroyMap();
  const today = manilaDate();
  const active = jobs.filter((j) => ['on_the_way', 'arrived', 'in_progress'].includes(j.stage));
  const rest = jobs.filter((j) => !active.includes(j));
  const groups: [string, Job[]][] = [];
  if (active.length) groups.push(['Now', active]);
  for (const j of rest) {
    const label = j.date < today ? 'Earlier' : fmtDay(j.date);
    const g = groups.find((x) => x[0] === label);
    if (g) g[1].push(j); else groups.push([label, [j]]);
  }
  const row = (j: Job) => `<li><a href="#/job/${j.visitId}">
      <div class="when">${esc(fmtTime(j.time))}<small>${esc(ampm(j.time))}${j.date < today ? ` · ${esc(j.date.slice(5).replace('-', '/'))}` : ''}</small></div>
      <div class="what"><b>${esc(j.service)}</b><span>${esc(j.barangay || j.address)}</span>${j.team.length > 1 ? `<span>With ${esc(j.team.filter((t) => t.id !== me?.id).map((t) => t.name.split(' ')[0]).join(', '))}</span>` : ''}<span class="chip ${esc(j.stage)}">${esc(STAGE_LABEL[j.stage] || j.stageLabel)}</span></div>
      ${ICON.chev}</a></li>`;
  const body = !loadedAt && !loadError
    ? `<div class="empty"><h2>Loading your jobs…</h2></div>`
    : jobs.length
      ? groups.map(([label, list]) => `<h2 class="day">${esc(label)}</h2><ul class="jobs">${list.map(row).join('')}</ul>`).join('')
      : `<div class="empty"><h2>No jobs yet</h2><p>New jobs show here when the office assigns you.<span class="tl">Lalabas dito ang bagong trabaho.</span></p></div>`;
  shell(
    `<h1>${esc(me ? `Hi, ${me.name.split(' ')[0]}` : 'FreshStart Crew')}<small>Your jobs</small></h1>
     <button class="ibtn" data-act="refresh" aria-label="Refresh jobs">${ICON.refresh}</button>
     <button class="ibtn" data-act="signout" aria-label="Sign out">${ICON.out}</button>`,
    `${loadError ? `<p class="err" role="alert">${esc(loadError)}</p>` : ''}${body}${loadedAt ? `<p class="updated">Updated ${esc(clock(loadedAt))}. Refreshes every minute.</p>` : ''}`,
  );
}

function contactBlock(title: string, name: string, mobile: string) {
  if (!mobile) return '';
  const intl = intlMobile(mobile);
  return `<div class="person"><p class="sub">${esc(title)}</p><b>${esc(name || 'Contact')}</b><p class="sub">${esc(mobile)}</p>
    <div class="row3">
      <a class="act" href="tel:${esc(intl)}">${ICON.call}Call</a>
      <a class="act" href="sms:${esc(intl)}">${ICON.sms}Text</a>
      <a class="act" href="viber://chat?number=${esc(encodeURIComponent(intl))}">${ICON.viber}Viber</a>
    </div></div>`;
}

function renderJob(id: number) {
  const j = jobs.find((x) => x.visitId === id);
  if (!j) {
    destroyMap();
    shell(`<a class="ibtn" href="#/" aria-label="Back to jobs">${ICON.back}</a><h1>Job</h1>`,
      `<div class="empty"><h2>${loadedAt ? 'This job isn’t on your list' : 'Loading…'}</h2><p>${loadedAt ? 'It may have been moved to another crew. Check with the office.' : ''}</p></div>`);
    return;
  }
  const dest = j.destination;
  const mapsUrl = dest
    ? `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent([j.address, j.barangay, 'Quezon City'].filter(Boolean).join(', '))}`;
  const notes: [string, string, string?][] = [
    ['To haul', j.haul || ''],
    ['Someone home', j.someoneHome], ['How to get in', j.access], ['Parking', j.parking], ['Pets', j.pets],
    ['Water and power', j.utilities], ['Building rules', j.buildingRules], ['Focus on', j.focus], ['Do not touch', j.avoid, 'avoid'], ['Instructions', j.instructions],
  ];
  const shownNotes = notes.filter((n) => n[1]);
  const idx = STEPS.findIndex((s) => s.stage === j.stage);
  const nx = NEXT[j.stage];
  const team = j.team.map((t) => t.name).join(', ');
  const onSite = ['arrived', 'in_progress'].includes(j.stage);
  const far = onSite && lastFix && (!dest || metres(lastFix, dest) > FAR_FROM_PIN_M);
  const pinOffer = onSite && (!dest || far);
  const otherTracking = j.stage === 'on_the_way' && !j.trackingByMe;

  const denied = gpsDenied ? `<div class="note" role="alert"><b>Location is blocked</b>The customer can’t see you coming. You can still press the buttons below.
      <ol><li>Turn on Location in your phone’s quick settings.</li><li>In Chrome, tap the icon left of the address bar (or ⋮ → Settings → Site settings → Location) and allow this site.</li><li>If you added the app to your home screen: phone Settings → Apps → Chrome → Permissions → Location → Allow.</li></ol>
      <button class="btn btn-line" data-act="retry-gps">Try again</button></div>` : '';

  shell(
    `<a class="ibtn" href="#/" aria-label="Back to jobs">${ICON.back}</a>
     <h1>${esc(j.service)}<small>${esc(fmtDay(j.date))}, ${esc(fmtTime(j.time))} ${esc(ampm(j.time))} · ${esc(j.ref)}</small></h1>`,
    `${denied}
    ${otherTracking ? `<div class="note"><b>A teammate is sharing location</b>Only one phone shares location per trip.</div>` : ''}
    <div id="jmap" class="map" role="img" aria-label="Map of the customer location"></div>
    <section class="sec">
      <p class="addr">${esc(j.address)}</p>
      ${j.landmark ? `<p class="sub">Near ${esc(j.landmark)}</p>` : ''}
      ${!dest ? `<p class="sub">No map pin yet. Use the address.</p>` : ''}
      <div class="row2"><a class="act" href="${esc(mapsUrl)}" target="_blank" rel="noopener">${ICON.map}Open in Google Maps</a>
      ${officePhone ? `<a class="act" href="tel:${esc(officePhone)}">${ICON.call}Call the office</a>` : ''}</div>
      ${pinOffer ? `<div class="note" style="margin:12px 0 0"><b>${dest ? 'You’re far from the map pin' : 'No map pin for this customer'}</b>If you’re at the right house, save this spot so next time the map is correct.<button class="btn btn-dark" data-act="save-pin">Save this spot as the customer’s location</button></div>` : ''}
    </section>
    <section class="sec">
      <h2>Customer</h2>
      ${contactBlock('Booked by', j.customerName, j.customerMobile)}
      ${j.onsiteMobile && j.onsiteMobile !== j.customerMobile ? contactBlock('On-site contact', j.onsiteName, j.onsiteMobile) : ''}
    </section>
    ${shownNotes.length ? `<section class="sec"><h2>Before you go in</h2><dl class="notes">${shownNotes.map(([k, v, c]) => `<div class="${c || ''}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>` : ''}
    ${j.photos?.length ? `<section class="sec"><h2>Customer photos</h2><div style="display:flex;flex-wrap:wrap;gap:8px">${j.photos.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Customer photo ${i + 1}" loading="lazy" style="width:96px;height:96px;object-fit:cover;border-radius:12px;display:block"></a>`).join('')}</div></section>` : ''}
    <section class="sec money"><div><h2 style="margin:0">To collect</h2><p class="team">${j.balanceDue ? 'Cash, GCash or bank transfer on the day' : 'Already paid'}</p></div><b>${j.balanceDue ? esc(peso(j.balanceDue)) : '₱0'}</b></section>
    ${team ? `<section class="sec"><h2 style="margin:0 0 4px">Team</h2><p class="team" style="margin:0">${esc(team)}</p></section>` : ''}`,
    'job-main',
  );

  // Step bar
  const bar = document.createElement('div');
  bar.className = 'stepbar';
  bar.innerHTML = `<ol class="steps" aria-label="Trip steps">${STEPS.map((s, i) => `<li class="${idx >= 0 && i < idx ? 'done' : i === idx ? 'now' : ''}${j.stage === 'done' ? ' done' : ''}">${esc(s.short)}</li>`).join('')}</ol>
    ${j.stage === 'cancelled' ? `<p class="finished">This visit was cancelled</p>`
      : j.stage === 'done' ? `<p class="finished">Job done. Salamat!</p>`
      : nx ? `<button class="btn btn-go" data-act="next" ${busy ? 'disabled' : ''}>${esc(nx.label)}<span class="tl">${esc(nx.tl)}</span></button>` : ''}`;
  root.appendChild(bar);

  // Map
  destroyMap();
  const el = document.getElementById('jmap')!;
  const centre: L.LatLngExpression = dest ? [dest.lat, dest.lng] : lastFix ? [lastFix.lat, lastFix.lng] : [14.7106, 121.0614];
  map = L.map(el, { zoomControl: false, attributionControl: true, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView(centre, dest ? 15 : 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  if (dest) L.marker([dest.lat, dest.lng], { icon: L.divIcon({ className: '', html: '<div class="mk-home"></div>', iconSize: [30, 30], iconAnchor: [15, 30] }), title: 'Customer' }).addTo(map);
  moveMe();
  if (dest && lastFix) map.fitBounds(L.latLngBounds([[dest.lat, dest.lng], [lastFix.lat, lastFix.lng]]), { padding: [30, 30], maxZoom: 16 });

  // One-off position when not tracking (for the map and the "far from pin" check).
  if (!tracker.active && j.stage !== 'done' && j.stage !== 'cancelled' && 'geolocation' in navigator && (!lastFix || Date.now() - lastFix.at > 60000)) {
    navigator.geolocation.getCurrentPosition((p) => {
      const first = !lastFix;
      lastFix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() };
      gpsDenied = false;
      if (location.hash === `#/job/${id}` && (first || onSite)) renderJob(id);
    }, (err) => { if (err.code === err.PERMISSION_DENIED && !gpsDenied) { gpsDenied = true; if (location.hash === `#/job/${id}`) renderJob(id); } }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 });
  }
}

// ---------- actions ----------
async function setStage(j: Job, stage: string) {
  busy = true; route();
  try {
    const r = await api(`/api/crew/jobs/${j.visitId}/stage`, { body: { stage } });
    if (r.job) jobs = jobs.map((x) => (x.visitId === j.visitId ? r.job : x));
    syncTracking();
    toast(stage === 'on_the_way' ? 'The customer can now see you on the map.' : stage === 'arrived' ? 'Location sharing stopped.' : stage === 'done' ? 'Job done. The office has been told.' : 'Saved.');
  } catch (e) {
    if (e instanceof AuthError) { busy = false; return signOut('Your sign-in expired. Please sign in again.'); }
    toast((e as Error).message);
    loadJobs(true);
  } finally { busy = false; route(); }
}

function onNext(j: Job) {
  const nx = NEXT[j.stage];
  if (!nx || busy) return;
  if (nx.stage === 'on_the_way' && ls.get(PRIVACY_KEY) !== '1') {
    const s = sheet(`<h2>Location sharing</h2>
      <p>Your location is shared with the customer and FreshStart only while you are on the way to a job.</p>
      <p>It stops when you press “I’ve arrived”. Keep this app open on screen while travelling, because phones pause GPS for web apps in the background.</p>
      <p class="tl" style="font-size:15px">Makikita ng customer at ng FreshStart ang lokasyon mo habang papunta ka lang sa trabaho.</p>
      <button class="btn btn-go" data-sheet="ok">I understand, start trip</button>
      <button class="btn btn-line" data-sheet="cancel">Not now</button>`);
    s.querySelector('[data-sheet="ok"]')!.addEventListener('click', () => { ls.set(PRIVACY_KEY, '1'); closeSheet(); setStage(j, 'on_the_way'); });
    s.querySelector('[data-sheet="cancel"]')!.addEventListener('click', closeSheet);
    return;
  }
  if (nx.stage === 'done') {
    const s = sheet(`<h2>Is the job done?</h2>
      <p>Check every room on the list and take your after photos first.${j.balanceDue ? ` Collect <b>${esc(peso(j.balanceDue))}</b> from the customer.` : ''}</p>
      <p class="tl" style="font-size:15px">Siguraduhing tapos na ang lahat bago pindutin.</p>
      <button class="btn btn-go" data-sheet="ok">Yes, job done</button>
      <button class="btn btn-line" data-sheet="cancel">Not yet</button>`);
    s.querySelector('[data-sheet="ok"]')!.addEventListener('click', () => { closeSheet(); setStage(j, 'done'); });
    s.querySelector('[data-sheet="cancel"]')!.addEventListener('click', closeSheet);
    return;
  }
  setStage(j, nx.stage);
}

async function savePin(j: Job) {
  const go = async (p: Pos) => {
    try {
      const r = await api(`/api/crew/jobs/${j.visitId}/destination`, { body: p });
      if (r.job) jobs = jobs.map((x) => (x.visitId === j.visitId ? r.job : x));
      toast('Saved. The customer’s pin is now here.');
    } catch (e) {
      if (e instanceof AuthError) return signOut('Your sign-in expired. Please sign in again.');
      toast((e as Error).message);
    }
    route();
  };
  if (lastFix && Date.now() - lastFix.at < 60000) return go(lastFix);
  toast('Getting your location…');
  navigator.geolocation.getCurrentPosition((p) => { lastFix = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, at: Date.now() }; go(lastFix); },
    () => toast('Can’t get your location. Turn on Location and try again.'), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
}

// ---------- routing ----------
function route() {
  if (!token) return renderSignIn();
  const m = location.hash.match(/^#\/job\/(\d+)/);
  if (m) renderJob(Number(m[1])); else renderList();
}

export function start(el: HTMLElement) {
  root = el;
  officePhone = el.dataset.officePhone || '';
  officeDisplay = el.dataset.officeDisplay || '';
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const m = location.hash.match(/^#\/job\/(\d+)/);
    const j = m ? jobs.find((x) => x.visitId === Number(m[1])) : undefined;
    if (act === 'refresh') { b.setAttribute('disabled', ''); loadJobs(); }
    else if (act === 'signout') {
      const s = sheet(`<h2>Sign out?</h2><p>You’ll need your mobile number and PIN to sign in again.</p><button class="btn btn-go" data-sheet="ok">Sign out</button><button class="btn btn-line" data-sheet="cancel">Stay signed in</button>`);
      s.querySelector('[data-sheet="ok"]')!.addEventListener('click', () => { closeSheet(); signOut(); });
      s.querySelector('[data-sheet="cancel"]')!.addEventListener('click', closeSheet);
    }
    else if (act === 'next' && j) onNext(j);
    else if (act === 'save-pin' && j) savePin(j);
    else if (act === 'retry-gps') { gpsDenied = false; lastFix = null; if (j?.stage === 'on_the_way' && j.trackingByMe) { tracker.stop(); syncTracking(); } route(); }
  });
  window.addEventListener('hashchange', () => { closeSheet(); route(); window.scrollTo(0, 0); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && token && Date.now() - loadedAt > 30000) loadJobs(true); });
  clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => { if (token && document.visibilityState === 'visible' && !document.querySelector('.scrim')) loadJobs(true); }, 60000);
  route();
  if (token) loadJobs();
}
