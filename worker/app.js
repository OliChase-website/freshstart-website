// FreshStart app backend: customer app (/api/app/*), crew app (/api/crew/*), visits, live GPS
// tracking and the admin Dispatch and Crew pages. Spec: docs/app-spec.md.
//
// Privacy (Data Privacy Act): crew GPS is stored only while that crew member is on the way to a
// visit, customers see it only for their own visit during "on the way", and the trail is deleted
// after 7 days.
import { json, esc, clean, now, manilaToday, safeEqual, token, site, getBooking, publicView, sendEmail, shell, alertAdmin, fmtDate, fmtTime, adminPage, db, statusLabel } from './index.js';
import { photoUrl } from './photos.js';
import { SERVICES, cityOf, peso, junkText } from '../src/lib/pricing.js';

const APP_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS customers (email TEXT PRIMARY KEY, name TEXT, mobile TEXT, created_at TEXT, last_login_at TEXT)',
  'CREATE TABLE IF NOT EXISTS login_codes (email TEXT PRIMARY KEY, code_hash TEXT, expires_at TEXT, attempts INTEGER DEFAULT 0, sent_count INTEGER DEFAULT 0, window_start TEXT)',
  'CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, kind TEXT, subject TEXT, created_at TEXT, expires_at TEXT)',
  'CREATE TABLE IF NOT EXISTS crew (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, mobile TEXT UNIQUE, pin_hash TEXT, active INTEGER DEFAULT 1, photo_url TEXT, failed_logins INTEGER DEFAULT 0, locked_until TEXT, created_at TEXT)',
  `CREATE TABLE IF NOT EXISTS visits (id INTEGER PRIMARY KEY AUTOINCREMENT, booking_ref TEXT, visit_date TEXT, visit_time TEXT, stage TEXT DEFAULT 'scheduled', on_the_way_at TEXT, arrived_at TEXT, started_at TEXT, done_at TEXT, tracking_crew_id INTEGER, note TEXT, created_at TEXT, updated_at TEXT)`,
  'CREATE INDEX IF NOT EXISTS visits_ref ON visits (booking_ref)',
  'CREATE INDEX IF NOT EXISTS visits_date ON visits (visit_date)',
  'CREATE TABLE IF NOT EXISTS visit_crew (visit_id INTEGER, crew_id INTEGER, PRIMARY KEY (visit_id, crew_id))',
  'CREATE TABLE IF NOT EXISTS crew_location (crew_id INTEGER PRIMARY KEY, visit_id INTEGER, lat REAL, lng REAL, accuracy REAL, heading REAL, speed REAL, at TEXT)',
  'CREATE TABLE IF NOT EXISTS location_trail (id INTEGER PRIMARY KEY AUTOINCREMENT, visit_id INTEGER, crew_id INTEGER, lat REAL, lng REAL, at TEXT)',
  'CREATE INDEX IF NOT EXISTS trail_visit ON location_trail (visit_id)',
];
let appReady = false;
async function adb(env) {
  const D = await db(env);
  if (!appReady) { await D.batch(APP_SCHEMA.map((s) => D.prepare(s))); appReady = true; }
  return D;
}

// ---------- helpers ----------
export const STAGES = ['scheduled', 'on_the_way', 'arrived', 'in_progress', 'done'];
export const STAGE_LABEL = { scheduled: 'Scheduled', on_the_way: 'Crew on the way', arrived: 'Crew has arrived', in_progress: 'Cleaning in progress', done: 'Done', cancelled: 'Cancelled' };
const STAGE_COL = { on_the_way: 'on_the_way_at', arrived: 'arrived_at', in_progress: 'started_at', done: 'done_at' };
const ACTIVE = ['on_the_way', 'arrived', 'in_progress'];
const hex = (a) => [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));
async function sha256(s) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))); }
async function pbkdf2(pin, salt, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256)));
}
async function hashPin(pin) { const salt = crypto.getRandomValues(new Uint8Array(16)); return `pbkdf2$100000$${hex(salt)}$${await pbkdf2(pin, salt, 100000)}`; }
async function checkPin(pin, stored) {
  const [k, iter, salt, h] = String(stored || '').split('$');
  if (k !== 'pbkdf2' || !h) return false;
  return safeEqual(await pbkdf2(pin, unhex(salt), Number(iter)), h);
}
export const inPH = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && lat >= 4 && lat <= 21 && lng >= 116 && lng <= 127;
const normMobile = (m) => { const x = String(m || '').replace(/[\s-]/g, ''); return /^(\+?63|0)9\d{9}$/.test(x) ? '0' + x.slice(-10) : ''; };
const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'Crew';
// Customers see the first name and the surname's initial ("Maria S."), never the full name or mobile.
const crewPublic = (c) => { const parts = String(c.name || '').trim().split(/\s+/); return { firstName: firstName(c.name), initial: (parts.length > 1 ? parts[parts.length - 1] : parts[0] || '').charAt(0).toUpperCase(), photo: c.photo_url || null }; };
const destOf = (b) => (inPH(b?.d?.lat, b?.d?.lng) ? { lat: b.d.lat, lng: b.d.lng } : null);
// ETA: straight line × 1.35 road factor at 18 km/h (Quezon City traffic), whole minutes, at least 1.
function etaMinutes(a, b) {
  if (!a || !b) return null;
  const R = 6371, r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  const km = 2 * R * Math.asin(Math.sqrt(h)) * 1.35;
  return Math.max(1, Math.ceil((km / 18) * 60));
}

// Sessions: random token to the device, only its SHA-256 stored.
async function newSession(env, kind, subject, days) {
  const t = token() + token();
  await env.DB.prepare('INSERT INTO sessions (token_hash, kind, subject, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256(t), kind, String(subject), now(), new Date(Date.now() + days * 864e5).toISOString()).run();
  return t;
}
async function sessionOf(req, env, kind) {
  const h = req.headers.get('Authorization') || '';
  if (!h.startsWith('Bearer ')) return null;
  const s = await env.DB.prepare('SELECT * FROM sessions WHERE token_hash = ? AND kind = ?').bind(await sha256(h.slice(7).trim()), kind).first();
  if (!s || s.expires_at < now()) return null;
  return s;
}
const readBody = async (req) => (await req.json().catch(() => null)) || {};

// ---------- visits ----------
async function visitsFor(env, ref) {
  const D = await adb(env);
  const vs = (await D.prepare('SELECT * FROM visits WHERE booking_ref = ? ORDER BY visit_date, visit_time, id').bind(ref).all()).results;
  if (!vs.length) return vs;
  const crew = (await D.prepare(`SELECT vc.visit_id, c.* FROM visit_crew vc JOIN crew c ON c.id = vc.crew_id WHERE vc.visit_id IN (${vs.map(() => '?').join(',')}) ORDER BY c.name`).bind(...vs.map((v) => v.id)).all()).results;
  for (const v of vs) v.crew = crew.filter((c) => c.visit_id === v.id);
  return vs;
}
const visitSummary = (v) => ({ id: v.id, date: v.visit_date, time: v.visit_time, stage: v.stage, stageLabel: STAGE_LABEL[v.stage], crew: v.crew.map(crewPublic) });
// The visit the customer cares about right now.
function pickLive(vs) {
  const today = manilaToday();
  const open = vs.filter((v) => v.stage !== 'cancelled');
  return open.find((v) => ACTIVE.includes(v.stage))
    || open.find((v) => v.stage === 'scheduled' && v.visit_date === today)
    || open.find((v) => v.stage === 'scheduled' && v.visit_date >= today)
    || [...open].reverse().find((v) => v.stage === 'done') || null;
}
async function liveView(env, b, vs) {
  const v = pickLive(vs);
  if (!v) return null;
  const destination = destOf(b);
  let crewLocation = null;
  if (v.stage === 'on_the_way' && v.tracking_crew_id) {
    const l = await env.DB.prepare('SELECT * FROM crew_location WHERE crew_id = ? AND visit_id = ?').bind(v.tracking_crew_id, v.id).first();
    if (l) crewLocation = { lat: l.lat, lng: l.lng, accuracy: l.accuracy, heading: l.heading, at: l.at };
  }
  const at = { scheduled: v.created_at, on_the_way: v.on_the_way_at, arrived: v.arrived_at, in_progress: v.started_at, done: v.done_at };
  return {
    visitId: v.id, date: v.visit_date, time: v.visit_time, stage: v.stage, stageLabel: STAGE_LABEL[v.stage],
    timeline: STAGES.map((s) => ({ stage: s, label: STAGE_LABEL[s], at: at[s] || null })),
    crew: v.crew.map(crewPublic), crewLocation, destination,
    etaMinutes: v.stage === 'on_the_way' ? etaMinutes(crewLocation, destination) : null,
    updatedAt: v.updated_at,
  };
}
// One-time bookings get their visit automatically (on confirm/complete, or when the admin opens them).
export async function ensureVisit(env, b) {
  if (!b || !b.job_date || SERVICES[b.service]?.monthly || ['cancelled', 'quote_requested'].includes(b.status)) return;
  const D = await adb(env);
  const has = await D.prepare('SELECT id FROM visits WHERE booking_ref = ? LIMIT 1').bind(b.ref).first();
  if (!has) await D.prepare('INSERT INTO visits (booking_ref, visit_date, visit_time, stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(b.ref, b.job_date, b.job_time, 'scheduled', now(), now()).run();
}
async function saveDestination(env, b, lat, lng) {
  await env.DB.prepare('UPDATE bookings SET details = ?, updated_at = ? WHERE ref = ?').bind(JSON.stringify({ ...b.d, lat, lng, pinAt: now() }), now(), b.ref).run();
}
const trackLink = (env, b) => `${site(env)}/app/track/?ref=${encodeURIComponent(b.ref)}&t=${b.token}`;

// ---------- router ----------
export async function appApi(req, env, ctx, url, path) {
  await adb(env);
  if (path.startsWith('/api/app/')) return customerApi(req, env, ctx, url, path);
  return crewApi(req, env, ctx, url, path);
}

// ---------- customer API ----------
async function customerApi(req, env, ctx, url, path) {
  const D = env.DB;
  if (path === '/api/app/login' && req.method === 'POST') {
    const email = clean((await readBody(req)).email, 200).toLowerCase();
    if (!emailOk(email)) return json({ error: 'Enter a valid email address.' }, 400);
    const row = await D.prepare('SELECT * FROM login_codes WHERE email = ?').bind(email).first();
    const fresh = !row || !row.window_start || Date.parse(row.window_start) < Date.now() - 3600e3;
    const sent = fresh ? 0 : row.sent_count;
    if (sent >= 5) return json({ error: 'Too many codes requested. Please try again in an hour.' }, 429);
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0');
    await D.prepare(`INSERT INTO login_codes (email, code_hash, expires_at, attempts, sent_count, window_start) VALUES (?, ?, ?, 0, ?, ?)
      ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, sent_count = excluded.sent_count, window_start = excluded.window_start`)
      .bind(email, await sha256(`${email}:${code}`), new Date(Date.now() + 600e3).toISOString(), sent + 1, fresh ? now() : row.window_start).run();
    if (!env.RESEND_API_KEY) console.log('DEV login code', email, code);
    ctx.waitUntil(sendEmail(env, { to: email, subject: `Your FreshStart sign-in code: ${code}`, html: shell('Your sign-in code', `<p>Use this code to sign in to the FreshStart app:</p><p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:16px 0">${code}</p><p style="font-size:13px;color:#4A5F5C">It works for 10 minutes. If you didn't ask for it, you can ignore this email.</p>`) }));
    return json({ ok: true });
  }
  if (path === '/api/app/verify' && req.method === 'POST') {
    const body = await readBody(req);
    const email = clean(body.email, 200).toLowerCase();
    const code = clean(body.code, 10).replace(/\D/g, '');
    const row = email && await D.prepare('SELECT * FROM login_codes WHERE email = ?').bind(email).first();
    const bad = () => json({ error: 'That code didn’t work. Check the latest email from us or request a new code.' }, 400);
    if (!row || !row.code_hash || row.expires_at < now() || row.attempts >= 5) return bad();
    if (!safeEqual(await sha256(`${email}:${code}`), row.code_hash)) { await D.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?').bind(email).run(); return bad(); }
    await D.prepare('UPDATE login_codes SET code_hash = NULL WHERE email = ?').bind(email).run();
    let c = await D.prepare('SELECT * FROM customers WHERE email = ?').bind(email).first();
    if (!c) {
      const last = await D.prepare('SELECT customer_name, mobile FROM bookings WHERE lower(email) = ? ORDER BY id DESC LIMIT 1').bind(email).first();
      await D.prepare('INSERT INTO customers (email, name, mobile, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)').bind(email, last?.customer_name || '', last?.mobile || '', now(), now()).run();
    } else await D.prepare('UPDATE customers SET last_login_at = ? WHERE email = ?').bind(now(), email).run();
    c = await D.prepare('SELECT * FROM customers WHERE email = ?').bind(email).first();
    return json({ token: await newSession(env, 'customer', email, 90), customer: { email: c.email, name: c.name || '', mobile: c.mobile || '' } });
  }
  const s = await sessionOf(req, env, 'customer');
  if (path === '/api/app/logout' && req.method === 'POST') {
    const h = (req.headers.get('Authorization') || '').slice(7).trim();
    if (h) await D.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(h)).run();
    return json({ ok: true });
  }
  if (path === '/api/app/me') {
    if (!s) return json({ error: 'Please sign in again.' }, 401);
    if (req.method === 'PATCH' || req.method === 'POST') {
      const body = await readBody(req);
      if ('name' in body) await D.prepare('UPDATE customers SET name = ? WHERE email = ?').bind(clean(body.name, 100), s.subject).run();
      if ('mobile' in body) {
        const m = normMobile(body.mobile);
        if (body.mobile && !m) return json({ error: 'Enter a Philippine mobile number, for example 0917 123 4567.' }, 400);
        await D.prepare('UPDATE customers SET mobile = ? WHERE email = ?').bind(m, s.subject).run();
      }
    }
    const c = await D.prepare('SELECT * FROM customers WHERE email = ?').bind(s.subject).first();
    const customer = { email: s.subject, name: c?.name || '', mobile: c?.mobile || '' };
    if (req.method !== 'GET') return json({ customer });
    const rows = (await D.prepare("SELECT ref FROM bookings WHERE lower(email) = ? ORDER BY COALESCE(job_date, '') DESC, id DESC LIMIT 100").bind(s.subject).all()).results;
    const bookings = [];
    for (const { ref } of rows) {
      const b = await getBooking(env, ref);
      const vs = await visitsFor(env, ref);
      const v = pickLive(vs);
      bookings.push({ ref, token: b.token, status: b.status, statusLabel: statusLabel[b.status], service: b.service_label, date: b.job_date, time: b.job_time, total: b.total, balance: Math.max(0, b.total - b.paid_amount), monthly: !!SERVICES[b.service]?.monthly, next: v ? visitSummary(v) : null, live: !!v && ACTIVE.includes(v.stage) });
    }
    return json({ customer, bookings });
  }
  const m = path.match(/^\/api\/app\/bookings\/(FS-\d{4}-\d{4,})(\/live|\/location)?$/);
  if (m) {
    const b = await getBooking(env, m[1]);
    const body = req.method === 'POST' ? await readBody(req) : {};
    const t = req.method === 'GET' ? url.searchParams.get('t') : body.t;
    const ok = b && ((t && safeEqual(t, b.token)) || (s && s.subject === String(b.email).toLowerCase()));
    if (!ok) return json({ error: 'Booking not found. Check the link in your email or sign in with the email you booked with.' }, 404);
    const vs = await visitsFor(env, b.ref);
    if (!m[2] && req.method === 'GET') return json({ booking: publicView(env, b), destination: destOf(b), visits: vs.map(visitSummary), live: await liveView(env, b, vs) });
    if (m[2] === '/live' && req.method === 'GET') return json(await liveView(env, b, vs));
    if (m[2] === '/location' && req.method === 'POST') {
      const lat = Number(body.lat), lng = Number(body.lng);
      if (!inPH(lat, lng)) return json({ error: 'Move the pin to your home in the Philippines.' }, 400);
      if (['cancelled', 'completed'].includes(b.status) && !vs.some((v) => v.stage === 'scheduled' || v.stage === 'on_the_way' || v.stage === 'arrived')) return json({ error: 'This booking is closed. Message us if something has changed.' }, 400);
      const v = pickLive(vs);
      if (v && ['in_progress', 'done'].includes(v.stage) && !vs.some((x) => x.stage === 'scheduled')) return json({ error: 'The crew is already there. Message us if the address is wrong.' }, 400);
      await saveDestination(env, b, lat, lng);
      return json({ destination: { lat, lng } });
    }
  }
  return json({ error: 'Not found.' }, 404);
}

// ---------- crew API ----------
async function crewJob(env, v, crewId) {
  const b = await getBooking(env, v.booking_ref);
  const d = b?.d || {};
  return {
    visitId: v.id, ref: v.booking_ref, date: v.visit_date, time: v.visit_time, stage: v.stage, stageLabel: STAGE_LABEL[v.stage], service: b?.service_label || '',
    customerName: b?.customer_name || '', customerMobile: b?.mobile || '', onsiteName: d.onsiteName || '', onsiteMobile: d.onsiteMobile || '',
    address: [d.street, d.subdivision, b?.barangay, cityOf(b?.barangay)].filter(Boolean).join(', '), landmark: d.landmark || '', barangay: b?.barangay || '', destination: destOf(b),
    access: [d.access, d.accessOther].filter(Boolean).join('. '), parking: d.parking || '', pets: d.pets || '', someoneHome: d.someoneHome || '', utilities: d.utilities || '',
    buildingRules: d.buildingRules || '', focus: d.focus || '', avoid: d.avoid || '', instructions: d.instructions || '', haul: junkText(d), photos: (b?.photos || []).map(photoUrl),
    team: (v.crew || []).map((c) => ({ id: c.id, name: c.name })), trackingByMe: v.stage === 'on_the_way' && v.tracking_crew_id === crewId,
    balanceDue: b ? Math.max(0, b.total - b.paid_amount) : 0,
  };
}
async function myVisit(env, id, crewId) {
  const v = await env.DB.prepare('SELECT v.* FROM visits v JOIN visit_crew vc ON vc.visit_id = v.id WHERE v.id = ? AND vc.crew_id = ?').bind(id, crewId).first();
  if (v) v.crew = (await env.DB.prepare('SELECT c.* FROM visit_crew vc JOIN crew c ON c.id = vc.crew_id WHERE vc.visit_id = ? ORDER BY c.name').bind(id).all()).results;
  return v;
}
async function crewApi(req, env, ctx, url, path) {
  const D = env.DB;
  if (path === '/api/crew/login' && req.method === 'POST') {
    const body = await readBody(req);
    const mobile = normMobile(body.mobile), pin = clean(body.pin, 10);
    const bad = () => json({ error: 'Wrong mobile number or PIN.' }, 400);
    if (!mobile || !/^\d{4,6}$/.test(pin)) return bad();
    const c = await D.prepare('SELECT * FROM crew WHERE mobile = ?').bind(mobile).first();
    if (!c || !c.active) return bad();
    if (c.locked_until && c.locked_until > now()) return json({ error: 'Too many wrong PINs. Try again in 15 minutes or ask the office to reset your PIN.' }, 429);
    if (!(await checkPin(pin, c.pin_hash))) {
      const n = (c.failed_logins || 0) + 1;
      await D.prepare('UPDATE crew SET failed_logins = ?, locked_until = ? WHERE id = ?').bind(n >= 5 ? 0 : n, n >= 5 ? new Date(Date.now() + 900e3).toISOString() : null, c.id).run();
      return bad();
    }
    await D.prepare('UPDATE crew SET failed_logins = 0, locked_until = NULL WHERE id = ?').bind(c.id).run();
    return json({ token: await newSession(env, 'crew', c.id, 30), crew: { id: c.id, name: c.name } });
  }
  if (path === '/api/crew/logout' && req.method === 'POST') {
    const h = (req.headers.get('Authorization') || '').slice(7).trim();
    if (h) await D.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(h)).run();
    return json({ ok: true });
  }
  const s = await sessionOf(req, env, 'crew');
  const me = s && await D.prepare('SELECT * FROM crew WHERE id = ? AND active = 1').bind(Number(s.subject)).first();
  if (!me) return json({ error: 'Please log in again.' }, 401);

  if (path === '/api/crew/jobs' && req.method === 'GET') {
    const today = manilaToday();
    const vs = (await D.prepare(`SELECT v.* FROM visits v JOIN visit_crew vc ON vc.visit_id = v.id WHERE vc.crew_id = ? AND v.stage != 'cancelled'
      AND ((v.visit_date BETWEEN ? AND ?) OR v.stage IN ('on_the_way','arrived','in_progress')) ORDER BY v.visit_date, v.visit_time, v.id`).bind(me.id, addDays(today, -1), addDays(today, 14)).all()).results;
    const jobs = [];
    for (const v of vs) {
      const b = await getBooking(env, v.booking_ref);
      if (!b || b.status === 'cancelled') continue;
      v.crew = (await D.prepare('SELECT c.* FROM visit_crew vc JOIN crew c ON c.id = vc.crew_id WHERE vc.visit_id = ? ORDER BY c.name').bind(v.id).all()).results;
      jobs.push(await crewJob(env, v, me.id));
    }
    return json({ crew: { id: me.id, name: me.name }, jobs });
  }
  if (path === '/api/crew/location' && req.method === 'POST') {
    const body = await readBody(req);
    const lat = Number(body.lat), lng = Number(body.lng);
    const v = await D.prepare("SELECT id FROM visits WHERE tracking_crew_id = ? AND stage = 'on_the_way' ORDER BY on_the_way_at DESC LIMIT 1").bind(me.id).first();
    if (!v) return json({ ok: false, tracking: false });
    if (!inPH(lat, lng)) return json({ error: 'Location is outside the Philippines.' }, 400);
    const prev = await D.prepare('SELECT * FROM crew_location WHERE crew_id = ?').bind(me.id).first();
    if (prev && prev.visit_id === v.id && Date.now() - Date.parse(prev.at) < 4000) return json({ ok: true, tracking: true, visitId: v.id, skipped: true });
    const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null);
    const at = now();
    const ops = [
      D.prepare(`INSERT INTO crew_location (crew_id, visit_id, lat, lng, accuracy, heading, speed, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(crew_id) DO UPDATE SET visit_id = excluded.visit_id, lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy, heading = excluded.heading, speed = excluded.speed, at = excluded.at`)
        .bind(me.id, v.id, lat, lng, num(body.accuracy), num(body.heading), num(body.speed), at),
      D.prepare('INSERT INTO location_trail (visit_id, crew_id, lat, lng, at) VALUES (?, ?, ?, ?, ?)').bind(v.id, me.id, lat, lng, at),
    ];
    // Delete location history older than 7 days, now and then.
    if (Math.random() < 0.02) {
      const cut = new Date(Date.now() - 7 * 864e5).toISOString();
      ops.push(D.prepare('DELETE FROM location_trail WHERE at < ?').bind(cut), D.prepare('DELETE FROM crew_location WHERE at < ?').bind(cut));
    }
    await D.batch(ops);
    return json({ ok: true, tracking: true, visitId: v.id });
  }
  const m = path.match(/^\/api\/crew\/jobs\/(\d+)\/(stage|destination)$/);
  if (m && req.method === 'POST') {
    const v = await myVisit(env, Number(m[1]), me.id);
    if (!v) return json({ error: 'This job isn’t assigned to you.' }, 404);
    const b = await getBooking(env, v.booking_ref);
    const body = await readBody(req);
    if (m[2] === 'destination') {
      const lat = Number(body.lat), lng = Number(body.lng);
      if (!inPH(lat, lng)) return json({ error: 'Location is outside the Philippines.' }, 400);
      await saveDestination(env, b, lat, lng);
      return json({ job: await crewJob(env, v, me.id) });
    }
    const stage = clean(body.stage, 20);
    if (v.stage === 'cancelled' || b?.status === 'cancelled') return json({ error: 'This job was cancelled. Call the office.' }, 400);
    if (STAGES.indexOf(stage) !== STAGES.indexOf(v.stage) + 1 || stage === 'scheduled') return json({ error: `This job is already "${STAGE_LABEL[v.stage]}".`, job: await crewJob(env, v, me.id) }, 409);
    // Location sharing starts on the job day only, never days ahead.
    if (stage === 'on_the_way' && v.visit_date && v.visit_date > manilaToday()) return json({ error: `This job is on ${fmtDate(v.visit_date)}. Tap "I'm on the way" on the day itself.`, job: await crewJob(env, v, me.id) }, 409);
    const t = now();
    await D.prepare(`UPDATE visits SET stage = ?, ${STAGE_COL[stage]} = ?, updated_at = ?${stage === 'on_the_way' ? ', tracking_crew_id = ?' : ''} WHERE id = ?`)
      .bind(...(stage === 'on_the_way' ? [stage, t, t, me.id, v.id] : [stage, t, t, v.id])).run();
    // Tracking ends as soon as the crew arrives.
    if (stage !== 'on_the_way') await D.prepare('UPDATE crew_location SET visit_id = NULL WHERE visit_id = ?').bind(v.id).run();
    const nv = await myVisit(env, v.id, me.id);
    if (stage === 'on_the_way' && b) {
      const names = nv.crew.map((c) => firstName(c.name)).join(' and ');
      ctx.waitUntil(Promise.all([
        sendEmail(env, { to: b.email, subject: `Your FreshStart crew is on the way (${b.ref})`, html: shell('Your crew is on the way', `<p>Hi ${esc(b.customer_name)},</p><p>${esc(names || 'Your crew')} ${nv.crew.length > 1 ? 'are' : 'is'} on the way for your ${esc(b.service_label)}. You can watch them on the map and see when they'll arrive.</p><p style="margin:20px 0"><a href="${esc(trackLink(env, b))}" style="display:inline-block;background:#FF9A5C;color:#16302D;text-decoration:none;font-weight:bold;border-radius:99px;padding:12px 20px">Track live</a></p><p style="font-size:13px;color:#4A5F5C">Booking ${esc(b.ref)}. Questions? Call or Viber 0927 937 3886.</p>`) }),
        alertAdmin(env, b, `Crew on the way (${me.name})`, { sms: false }),
      ]));
    }
    if (stage === 'done' && b) ctx.waitUntil(alertAdmin(env, b, `Job done (${me.name})${b.total > b.paid_amount ? `: collect ${peso(b.total - b.paid_amount)}` : ''}`));
    return json({ job: await crewJob(env, nv, me.id) });
  }
  return json({ error: 'Not found.' }, 404);
}

// ---------- admin ----------
const LEAFLET = '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css"><script src="https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"></script>';
const TILES = "L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap contributors'})";
const back = (url, to) => Response.redirect(`${url.origin}${to}`, 303);
const page = (title, inner) => adminPage(title, inner);
const crewIds = (form) => form.getAll('crew').map(Number).filter((n) => n > 0);
async function setVisitCrew(D, visitId, ids) {
  await D.batch([D.prepare('DELETE FROM visit_crew WHERE visit_id = ?').bind(visitId), ...ids.map((c) => D.prepare('INSERT OR IGNORE INTO visit_crew (visit_id, crew_id) VALUES (?, ?)').bind(visitId, c))]);
}

// Handles /admin/crew*, /admin/dispatch, /admin/api/live and the visit/location forms. Returns null otherwise.
export async function adminApp(req, env, ctx, url, path) {
  const mine = /^\/admin\/(crew|dispatch|api\/live)(\/|$)/.test(path) || /^\/admin\/booking\/[^/]+\/(visit|location)/.test(path);
  if (!mine) return null; // leave the request body for the booking actions in index.js
  const D = await adb(env);
  if (req.method === 'POST') {
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Bad origin', { status: 403 });
  }
  const form = req.method === 'POST' && /form/.test(req.headers.get('content-type') || '') ? await req.formData() : new FormData();

  if (path === '/admin/crew') {
    let msg = '';
    if (req.method === 'POST') {
      const name = clean(form.get('name'), 80), mobile = normMobile(form.get('mobile')), pin = clean(form.get('pin'), 10);
      if (!name || !mobile || !/^\d{4,6}$/.test(pin)) msg = 'Enter a name, a Philippine mobile number and a 4 to 6 digit PIN.';
      else if (await D.prepare('SELECT id FROM crew WHERE mobile = ?').bind(mobile).first()) msg = 'That mobile number is already on the crew list.';
      else { await D.prepare('INSERT INTO crew (name, mobile, pin_hash, active, created_at) VALUES (?, ?, ?, 1, ?)').bind(name, mobile, await hashPin(pin), now()).run(); return back(url, '/admin/crew'); }
    }
    const rows = (await D.prepare('SELECT c.*, l.at AS seen_at, l.visit_id AS tracking FROM crew c LEFT JOIN crew_location l ON l.crew_id = c.id ORDER BY c.active DESC, c.name').all()).results;
    return page('Crew', `<h1 style="margin:8px 0">Crew</h1>${msg ? `<div class="card" style="background:#FFD9C2">${esc(msg)}</div>` : ''}
<div class="card"><p style="margin:0 0 8px">Cleaners sign in to the crew app at <a href="/crew/">${esc(site(env))}/crew/</a> with their mobile number and PIN. Their location is shared only while they're on the way to a job.</p></div>
<table class="list"><tr><th>Name</th><th>Mobile</th><th>Status</th><th>Last location</th><th>PIN</th><th></th></tr>${rows.map((c) => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.mobile)}</td><td>${c.active ? 'Active' : 'Inactive'}${c.locked_until && c.locked_until > now() ? ' (locked: too many wrong PINs)' : ''}</td><td>${c.seen_at ? `${esc(manilaTime(c.seen_at))}${c.tracking ? ' · <b>on the way now</b>' : ''}` : '—'}</td>
<td><form class="inline" method="post" action="/admin/crew/${c.id}/pin"><input name="pin" inputmode="numeric" pattern="\\d{4,6}" placeholder="New PIN" style="width:100px" required><button>Reset PIN</button></form></td>
<td><form class="inline" method="post" action="/admin/crew/${c.id}/toggle"><button class="btn2">${c.active ? 'Deactivate' : 'Activate'}</button></form></td></tr>`).join('') || '<tr><td colspan="6">No crew yet. Add your first cleaner below.</td></tr>'}</table>
<div class="card"><h3 style="margin-top:0">Add a crew member</h3><form method="post" action="/admin/crew" class="inline"><input name="name" placeholder="Full name" required><input name="mobile" placeholder="09XX XXX XXXX" inputmode="tel" required><input name="pin" placeholder="PIN (4–6 digits)" inputmode="numeric" pattern="\\d{4,6}" required><button>Add</button></form><p style="font-size:13px;color:#4A5F5C">Give the PIN to the cleaner in person or by Viber. Only the first name is shown to customers.</p></div>`);
  }
  let m = path.match(/^\/admin\/crew\/(\d+)\/(pin|toggle)$/);
  if (m && req.method === 'POST') {
    if (m[2] === 'pin') {
      const pin = clean(form.get('pin'), 10);
      if (!/^\d{4,6}$/.test(pin)) return new Response('The PIN must be 4 to 6 digits.', { status: 400 });
      await D.prepare('UPDATE crew SET pin_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').bind(await hashPin(pin), Number(m[1])).run();
      await D.prepare("DELETE FROM sessions WHERE kind = 'crew' AND subject = ?").bind(m[1]).run();
    } else {
      await D.prepare('UPDATE crew SET active = 1 - active WHERE id = ?').bind(Number(m[1])).run();
      await D.prepare("DELETE FROM sessions WHERE kind = 'crew' AND subject = ?").bind(m[1]).run();
    }
    return back(url, '/admin/crew');
  }

  m = path.match(/^\/admin\/booking\/(FS-\d{4}-\d{4,})\/(visit\/add|visit\/(\d+)\/(crew|cancel)|location)$/);
  if (m && req.method === 'POST') {
    const ref = m[1];
    const b = await getBooking(env, ref);
    if (!b) return new Response('Not found', { status: 404 });
    if (m[2] === 'visit/add') {
      const date = clean(form.get('date'), 10), time = clean(form.get('time'), 5);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return new Response('Choose a date and a time.', { status: 400 });
      const r = await D.prepare('INSERT INTO visits (booking_ref, visit_date, visit_time, stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(ref, date, time, 'scheduled', now(), now()).run();
      await setVisitCrew(D, r.meta.last_row_id, crewIds(form));
    } else if (m[4] === 'crew') {
      await setVisitCrew(D, Number(m[3]), crewIds(form));
    } else if (m[4] === 'cancel') {
      await D.prepare("UPDATE visits SET stage = 'cancelled', updated_at = ? WHERE id = ? AND booking_ref = ?").bind(now(), Number(m[3]), ref).run();
      await D.prepare('UPDATE crew_location SET visit_id = NULL WHERE visit_id = ?').bind(Number(m[3])).run();
    } else {
      const lat = Number(form.get('lat')), lng = Number(form.get('lng'));
      if (String(form.get('lat') || '').trim() === '') { const d = { ...b.d }; delete d.lat; delete d.lng; await D.prepare('UPDATE bookings SET details = ? WHERE ref = ?').bind(JSON.stringify(d), ref).run(); }
      else if (!inPH(lat, lng)) return new Response('Location must be in the Philippines.', { status: 400 });
      else await saveDestination(env, b, lat, lng);
    }
    return back(url, `/admin/booking/${ref}#visits`);
  }

  if (path === '/admin/api/live') return json(await liveBoard(env));
  if (path === '/admin/dispatch') {
    return page('Dispatch', `${LEAFLET}<h1 style="margin:8px 0">Dispatch <small style="font-size:14px;color:#4A5F5C" id="upd"></small></h1>
<div id="map" style="height:55vh;min-height:320px;border-radius:12px;margin:0 0 12px"></div><div id="list"></div>
<p style="font-size:13px;color:#4A5F5C">Green: crew on the way right now. Grey: last known location (only recorded while on the way). Orange pins: today's job addresses. Updates every 10 seconds.</p>
<script>
const map=L.map('map').setView([14.7106,121.0614],13);${TILES}.addTo(map);
const layer=L.layerGroup().addTo(map);let fitted=false;
const e=(s)=>String(s??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const t12=(t)=>{if(!t)return'';const[h,m]=t.split(':').map(Number);return((h+11)%12+1)+':'+String(m).padStart(2,'0')+(h<12?' AM':' PM')};
const ago=(iso)=>{const s=Math.round((Date.now()-Date.parse(iso))/1000);return s<90?s+' s ago':s<5400?Math.round(s/60)+' min ago':Math.round(s/3600)+' h ago'};
async function load(){try{const r=await fetch('/admin/api/live',{credentials:'same-origin'});const d=await r.json();layer.clearLayers();const pts=[];
for(const v of d.visits){if(v.destination){pts.push([v.destination.lat,v.destination.lng]);L.circleMarker([v.destination.lat,v.destination.lng],{radius:9,color:'#9C3F14',fillColor:'#FF9A5C',fillOpacity:1}).bindPopup('<b>'+e(v.ref)+'</b> '+e(t12(v.time))+'<br>'+e(v.customer)+'<br>'+e(v.address)).addTo(layer)}}
for(const c of d.crew){if(c.lat==null)continue;pts.push([c.lat,c.lng]);L.circleMarker([c.lat,c.lng],{radius:11,color:'#fff',weight:3,fillColor:c.tracking?'#1C9A6C':'#8A9A97',fillOpacity:1}).bindTooltip(e(c.name)+(c.tracking?' · on the way':' · '+ago(c.at)),{permanent:true,direction:'top'}).addTo(layer)}
if(!fitted&&pts.length){map.fitBounds(pts,{padding:[40,40],maxZoom:15});fitted=true}
document.getElementById('list').innerHTML='<table class="list"><tr><th>Time</th><th>Booking</th><th>Stage</th><th>Crew</th><th>Customer and address</th></tr>'+(d.visits.map(v=>'<tr><td>'+e(v.date===d.date?t12(v.time):v.date+' '+t12(v.time))+'</td><td><a href="/admin/booking/'+e(v.ref)+'#visits"><b>'+e(v.ref)+'</b></a><br><small>'+e(v.service)+'</small></td><td><span class="pill">'+e(v.stageLabel)+'</span>'+(v.etaMinutes?'<br><small>about '+v.etaMinutes+' min away</small>':'')+'</td><td>'+(e(v.crew.join(', '))||'<b style="color:#9C3F14">No crew assigned</b>')+'</td><td>'+e(v.customer)+'<br><small>'+e(v.address)+(v.destination?'':' · <b>no map pin</b>')+'</small></td></tr>').join('')||'<tr><td colspan="5">No visits today.</td></tr>')+'</table>';
document.getElementById('upd').textContent='Updated '+new Date().toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit',second:'2-digit'});}catch(err){document.getElementById('upd').textContent='Could not update. Retrying…'}}
load();setInterval(load,10000);
</script>`);
  }
  return null;
}
const manilaTime = (iso) => (iso ? new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '');

async function liveBoard(env) {
  const D = env.DB;
  const today = manilaToday();
  const vs = (await D.prepare("SELECT * FROM visits WHERE (visit_date = ? AND stage != 'cancelled') OR stage IN ('on_the_way','arrived','in_progress') ORDER BY visit_date, visit_time, id").bind(today).all()).results;
  const visits = [];
  for (const v of vs) {
    const b = await getBooking(env, v.booking_ref);
    if (!b) continue;
    const crew = (await D.prepare('SELECT c.name FROM visit_crew vc JOIN crew c ON c.id = vc.crew_id WHERE vc.visit_id = ? ORDER BY c.name').bind(v.id).all()).results.map((c) => c.name);
    let eta = null;
    if (v.stage === 'on_the_way' && v.tracking_crew_id) {
      const l = await D.prepare('SELECT lat, lng FROM crew_location WHERE crew_id = ? AND visit_id = ?').bind(v.tracking_crew_id, v.id).first();
      eta = etaMinutes(l, destOf(b));
    }
    visits.push({ id: v.id, ref: v.booking_ref, date: v.visit_date, time: v.visit_time, stage: v.stage, stageLabel: STAGE_LABEL[v.stage], service: b.service_label, customer: `${b.customer_name}, ${b.mobile}`, address: [b.d.street, b.d.subdivision, b.barangay].filter(Boolean).join(', '), destination: destOf(b), crew, etaMinutes: eta });
  }
  const crew = (await D.prepare('SELECT c.id, c.name, l.lat, l.lng, l.at, l.visit_id FROM crew c LEFT JOIN crew_location l ON l.crew_id = c.id WHERE c.active = 1 ORDER BY c.name').all()).results
    .map((c) => ({ id: c.id, name: c.name, lat: c.lat, lng: c.lng, at: c.at, tracking: !!c.visit_id, visitId: c.visit_id || null }));
  return { date: today, visits, crew };
}

// "Visits and crew" card on /admin/booking/:ref.
export async function adminVisitsCard(env, b) {
  const D = await adb(env);
  await ensureVisit(env, b);
  const vs = await visitsFor(env, b.ref);
  const crew = (await D.prepare('SELECT * FROM crew WHERE active = 1 ORDER BY name').all()).results;
  const boxes = (sel = []) => crew.map((c) => `<label style="margin-right:12px;white-space:nowrap"><input type="checkbox" name="crew" value="${c.id}" ${sel.includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('') || '<a href="/admin/crew">Add crew first</a>';
  const dest = destOf(b);
  const rows = vs.map((v) => `<tr><td>${esc(fmtDate(v.visit_date))}<br>${esc(fmtTime(v.visit_time))}</td><td><span class="pill">${esc(STAGE_LABEL[v.stage])}</span></td><td>${v.stage === 'cancelled' || v.stage === 'done' ? esc(v.crew.map((c) => c.name).join(', ') || '—') : `<form class="inline" method="post" action="/admin/booking/${esc(b.ref)}/visit/${v.id}/crew">${boxes(v.crew.map((c) => c.id))}<button>Save crew</button></form>`}</td><td>${['scheduled', 'on_the_way', 'arrived'].includes(v.stage) ? `<form class="inline" method="post" action="/admin/booking/${esc(b.ref)}/visit/${v.id}/cancel" onsubmit="return confirm('Cancel this visit?')"><button class="btn2">Cancel visit</button></form>` : ''}</td></tr>`).join('');
  const lastCrew = vs.length ? vs[vs.length - 1].crew.map((c) => c.id) : [];
  return `<div class="card" id="visits"><h3 style="margin-top:0">Visits and crew</h3>
${vs.length ? `<table class="list"><tr><th>Date</th><th>Stage</th><th>Crew</th><th></th></tr>${rows}</table>` : `<p>No visits yet.${SERVICES[b.service]?.monthly ? ' Add each plan visit below.' : ' A visit is added automatically once the booking has a date.'}</p>`}
<form method="post" action="/admin/booking/${esc(b.ref)}/visit/add" style="margin-top:12px"><b>Add visit</b><br><input type="date" name="date" required> <input type="time" name="time" value="${esc(b.job_time || '08:00')}" required><br>${boxes(lastCrew)}<br><button>Add visit</button></form>
<p style="font-size:13px;color:#4A5F5C">Customer tracking page: <a href="${esc(trackLink(env, b))}">${esc(`/app/track/?ref=${b.ref}`)}</a></p></div>
<div class="card"><h3 style="margin-top:0">Customer location: ${dest ? 'set' : '<span style="color:#9C3F14">not set</span>'}</h3>
${LEAFLET}<div id="pick" style="height:260px;border-radius:12px;margin:0 0 8px"></div>
<form class="inline" method="post" action="/admin/booking/${esc(b.ref)}/location">Lat <input name="lat" id="plat" value="${dest ? dest.lat : ''}" style="width:120px"> Lng <input name="lng" id="plng" value="${dest ? dest.lng : ''}" style="width:120px"><button>Save location</button></form>
<p style="font-size:13px;color:#4A5F5C">Tap the map to place the pin. Leave both boxes empty and save to clear it.</p>
<script>(function(){const s=${dest ? JSON.stringify([dest.lat, dest.lng]) : 'null'};const m=L.map('pick').setView(s||[14.7106,121.0614],s?17:13);${TILES}.addTo(m);let k=s?L.marker(s).addTo(m):null;
m.on('click',(e)=>{const p=[+e.latlng.lat.toFixed(6),+e.latlng.lng.toFixed(6)];k?k.setLatLng(p):(k=L.marker(p).addTo(m));document.getElementById('plat').value=p[0];document.getElementById('plng').value=p[1]})})();</script></div>`;
}
