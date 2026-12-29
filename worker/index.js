// FreshStart booking API and admin, running on the same Cloudflare Worker that serves the site.
// /api/*   booking form, payment reference, booking status (public)
// /admin*  booking list and payment verification (password protected)
// Everything else falls through to the static site in dist/.
//
// Settings (Cloudflare → Workers → freshstart-website → Settings → Variables and Secrets).
// Add these as type "Secret" so a deploy never wipes them:
//   ADMIN_PASSWORD        password for /admin (username: admin)
//   RESEND_API_KEY        Resend API key for emails
//   GCASH_NAME, GCASH_NUMBER                      shown to customers after they book
//   BANK_NAME, BANK_ACCOUNT_NAME, BANK_ACCOUNT_NUMBER
//   SEMAPHORE_API_KEY     optional: SMS alerts to ALERT_MOBILE through Semaphore
//   SHEET_WEBHOOK_URL, SHEET_TOKEN   Google Sheet log (Apps Script web app in sheets/apps-script.gs)
//   RESEND_WEBHOOK_SECRET, FORWARD_TO  forward mail received at info@ to a phone inbox (e.g. Gmail);
//                         RESEND_API_KEY then needs Full access so the Worker can read received mail
// Plain settings live in wrangler.jsonc "vars": FROM_EMAIL, ALERT_EMAIL, ALERT_MOBILE, SITE_URL.
import { appApi, adminApp, adminVisitsCard, ensureVisit, inPH } from './app.js';
import { photosApi, photoIds, photoUrl, photoGrid, photoLinks } from './photos.js';
import { quote, cityOf, SERVICES, AREAS, OUTSIDE_AREAS, isOutside, peso, PAY_LABEL, isWeekend, MEMBER_OFFER, worthText, thanksApplies, junkText } from '../src/lib/pricing.js';
import { isClosed, closedMsg } from '../src/lib/closed.js';

const SCHEMA = `CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT UNIQUE,
  token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL,
  service TEXT NOT NULL,
  service_label TEXT NOT NULL,
  job_date TEXT,
  job_time TEXT,
  customer_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT NOT NULL,
  barangay TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  due_now INTEGER NOT NULL DEFAULT 0,
  pay_type TEXT,
  paid_amount INTEGER NOT NULL DEFAULT 0,
  pay_method TEXT,
  pay_reference TEXT,
  pay_submitted_at TEXT,
  pay_confirmed_at TEXT,
  details TEXT NOT NULL,
  quote TEXT NOT NULL,
  admin_note TEXT
)`;
const PHOTO_SCHEMA = ['CREATE TABLE IF NOT EXISTS booking_photos (id TEXT PRIMARY KEY, booking_ref TEXT NOT NULL, created_at TEXT NOT NULL, data BLOB NOT NULL)', 'CREATE INDEX IF NOT EXISTS booking_photos_ref ON booking_photos (booking_ref)'];
let schemaReady = false;
async function db(env) {
  if (!schemaReady) { await env.DB.batch([SCHEMA, ...PHOTO_SCHEMA].map((s) => env.DB.prepare(s))); schemaReady = true; }
  return env.DB;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, ctx, url);
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return await admin(req, env, ctx, url);
    } catch (e) {
      console.error(e);
      if (url.pathname.startsWith('/api/')) return json({ error: 'Something went wrong on our side. Please message us on Messenger or Viber.' }, 500);
      return new Response('Server error', { status: 500 });
    }
    return env.ASSETS.fetch(req);
  },
};

// ---------- helpers ----------
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
const now = () => new Date().toISOString();
const manilaToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const refOf = (id) => `FS-${manilaToday().slice(0, 4)}-${String(id).padStart(4, '0')}`;
function token() { const a = new Uint8Array(16); crypto.getRandomValues(a); return [...a].map((b) => b.toString(16).padStart(2, '0')).join(''); }
function safeEqual(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || !b || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0;
}
const site = (env) => env.SITE_URL || 'https://freshstartcleaningqc.com';
const statusLabel = {
  awaiting_payment: 'Waiting for payment',
  payment_submitted: 'Payment sent, being checked',
  confirmed: 'Confirmed',
  completed: 'Completed and paid in full',
  quote_requested: 'Quote requested',
  cancelled: 'Cancelled',
};
function paymentDetails(env) {
  return {
    gcashName: env.GCASH_NAME || '', gcashNumber: env.GCASH_NUMBER || '',
    bankName: env.BANK_NAME || '', bankAccountName: env.BANK_ACCOUNT_NAME || '', bankAccountNumber: env.BANK_ACCOUNT_NUMBER || '',
  };
}

// ---------- validation ----------
// Optional details the customer can add after booking (access, instructions, property). Bathrooms is set at booking and prices the home; editing it later does not change the price.
const EXTRA_FIELDS = ['propertyType', 'floors', 'bedrooms', 'bathrooms', 'condition', 'landmark', 'someoneHome', 'onsiteName', 'onsiteMobile', 'access', 'accessOther', 'buildingRules', 'parking', 'utilities', 'pets', 'focus', 'avoid', 'instructions', 'heardFrom', 'company'];
const LONG_FIELDS = ['instructions', 'focus', 'avoid', 'buildingRules', 'access', 'accessOther'];
const PIN_RE = /\b(pin|code|passcode|password)\b\D{0,12}\d{3,}/i;
// Where the booking came from (?source=facebook, messenger, pwa...): short lowercase tag only.
const cleanSource = (v) => { const x = clean(v, 40).toLowerCase(); return /^[a-z0-9_-]+$/.test(x) ? x : ''; };
const SOURCE_LABEL = { facebook: 'Facebook', messenger: 'Messenger', pwa: 'Home screen app', app: 'FreshStart app', google: 'Google', viber: 'Viber', 'upsell-booking': 'Plan offer (booking page)', 'upsell-email': 'Plan offer (booking email)', 'upsell-after-job': 'Plan offer (thank-you email)' };
const sourceText = (d) => (d?.source ? SOURCE_LABEL[d.source] || d.source : '');
const offerText = (b) => (b.q?.memberOffer ? b.q.memberOffer.label || MEMBER_OFFER.label : '');
const offerWorth = (b) => (b.q?.memberOffer?.worth ? ` (${worthText(b.q.memberOffer.worth)}, done in the first month)` : '');
// One-line summary of the optional details, for the sheet log.
function extrasSummary(d = {}) {
  return [
    ['Property', [d.propertyType, d.floors && `${d.floors} floor(s)`, d.bedrooms && `${d.bedrooms} bedroom(s)`, d.bathrooms && `${d.bathrooms} bathroom(s)`, d.condition].filter(Boolean).join(', ')],
    ['Landmark', d.landmark], ['Someone home', d.someoneHome], ['On-site contact', [d.onsiteName, d.onsiteMobile].filter(Boolean).join(', ')],
    ['Access', [d.access, d.accessOther].filter(Boolean).join('. ')], ['Building rules', d.buildingRules], ['Parking', d.parking], ['Water/power', d.utilities],
    ['Pets', d.pets], ['Focus on', d.focus], ['Do not touch', d.avoid], ['Instructions', d.instructions], ['Company', d.company], ['Heard from', d.heardFrom],
  ].filter((r) => r[1]).map(([k, v]) => `${k}: ${v}`).join('; ');
}
const TIMES = ['07:00', '08:00', '09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00'];
function validate(body) {
  const e = [];
  const d = {};
  d.service = clean(body.service, 40);
  if (!SERVICES[d.service]) e.push('Choose a service.');
  for (const k of ['name', 'mobile', 'email', 'street', 'subdivision', 'barangayOther', 'landmark', 'onsiteName', 'onsiteMobile', 'access', 'accessOther', 'buildingRules', 'parking', 'pets', 'focus', 'avoid', 'instructions', 'propertyType', 'floors', 'bedrooms', 'bathrooms', 'condition', 'unit', 'tier', 'term', 'plan', 'carType', 'someoneHome', 'utilities', 'heardFrom', 'company']) {
    d[k] = clean(body[k], ['instructions', 'focus', 'avoid', 'buildingRules', 'access', 'accessOther'].includes(k) ? 1000 : 200);
  }
  for (const k of ['sqm', 'rooms', 'stains', 'band', 'bulky', 'sacks']) d[k] = body[k] === undefined || body[k] === '' ? '' : Number(body[k]);
  for (const k of ['linen', 'backToBack', 'moss', 'rainyCut', 'isClinic', 'commit3', 'heavy']) d[k] = !!body[k];
  d.source = cleanSource(body.source);
  // Optional map pin from the app (where the crew should go). Saved in details as lat/lng.
  if (body.lat != null && body.lat !== '') {
    const lat = Number(body.lat), lng = Number(body.lng);
    if (inPH(lat, lng)) { d.lat = lat; d.lng = lng; } else e.push('Move the map pin to your home in the Philippines.');
  }
  // A tracked link (?source=facebook) answers "How did you hear about us?" when the customer has not.
  if (!d.heardFrom && ['facebook', 'messenger', 'google'].includes(d.source)) d.heardFrom = SOURCE_LABEL[d.source];
  d.addons = body.addons && typeof body.addons === 'object' ? Object.fromEntries(Object.entries(body.addons).slice(0, 10).map(([k, v]) => [clean(k, 20), typeof v === 'boolean' ? v : Number(v) || 0])) : {};
  d.cars = Array.isArray(body.cars) ? body.cars.slice(0, 6).map((c) => ({ type: clean(c?.type, 10) })) : [];
  d.barangay = clean(body.barangay, 60);
  if (![...AREAS, ...OUTSIDE_AREAS].includes(d.barangay)) e.push('Choose your area.');
  d.date = clean(body.date, 10);
  d.time = clean(body.time, 5);
  const s = SERVICES[d.service];
  const needsDate = s && !s.monthly && s.kind !== 'quote';
  if (d.date || needsDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) e.push('Choose a date.');
    else {
      const today = manilaToday();
      const max = new Date(Date.now() + 8 * 3600e3 + 120 * 864e5).toISOString().slice(0, 10);
      if (d.date <= today) e.push('Choose a date from tomorrow onwards. For same-day jobs, please call or message us.');
      if (d.date > max) e.push('Choose a date within the next 4 months.');
      if (isClosed(d.date)) e.push(closedMsg(d.date));
    }
    if (!TIMES.includes(d.time)) e.push('Choose a start time.');
  }
  if (!d.name) e.push('Enter the contact person’s name.');
  if (!/^(\+?63|0)9\d{9}$/.test(d.mobile.replace(/[\s-]/g, ''))) e.push('Enter a Philippine mobile number, for example 0917 123 4567.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) e.push('Enter a valid email address for your confirmation.');
  if (!d.street) e.push('Enter the house or unit number and street.');
  if (isOutside(d.barangay) && !d.barangayOther) e.push('Enter your barangay.');
  if (!body.consent) e.push('Please agree to the booking terms and privacy notice.');
  // Ask people not to send codes; reject obvious PINs in the access fields.
  if (PIN_RE.test(`${d.access} ${d.accessOther} ${d.instructions}`)) e.push('Please remove gate codes or PINs. We ask for those on the job day only.');
  return { d, errors: e };
}

// ---------- API ----------
async function api(req, env, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '');
  if (path === '/api/inbound' && req.method === 'POST') return inbound(req, env, ctx);
  if (path.startsWith('/api/app/') || path.startsWith('/api/crew/')) return appApi(req, env, ctx, url, path);
  const photoRes = await photosApi(req, env, ctx, path);
  if (photoRes) return photoRes;
  if (path === '/api/bookings' && req.method === 'POST') {
    const body = await req.json().catch(() => null);
    if (!body) return json({ error: 'Invalid request.' }, 400);
    if (body.website) return json({ error: 'Invalid request.' }, 400); // honeypot
    const { d, errors } = validate(body);
    if (errors.length) return json({ error: errors[0], errors }, 400);
    const q = quote(d);
    if (q.errors.length) return json({ error: q.errors[0], errors: q.errors }, 400);
    const status = q.quoteOnly ? 'quote_requested' : 'awaiting_payment';
    const t = token();
    const D = await db(env);
    const r = await D.prepare(`INSERT INTO bookings (token, created_at, updated_at, status, service, service_label, job_date, job_time, customer_name, mobile, email, barangay, total, due_now, pay_type, details, quote)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
      t, now(), now(), status, d.service, SERVICES[d.service].label, d.date || null, d.time || null, d.name, d.mobile, d.email,
      isOutside(d.barangay) ? `${d.barangayOther} (${d.barangay})` : d.barangay, q.total, q.dueNow, q.payType, JSON.stringify(d), JSON.stringify(q),
    ).run();
    const id = r.meta.last_row_id;
    const ref = refOf(id);
    await D.prepare('UPDATE bookings SET ref = ? WHERE id = ?').bind(ref, id).run();
    const b = await getBooking(env, ref);
    ctx.waitUntil(Promise.all([emailCustomerNew(env, b), alertAdmin(env, b, q.quoteOnly ? 'New quote request' : 'New booking'), syncSheet(env, b, q.quoteOnly ? 'Quote requested' : 'Booked', 0)]));
    return json({ ref, token: t, status, link: `/booking/?ref=${encodeURIComponent(ref)}&t=${t}` });
  }
  const m = path.match(/^\/api\/bookings\/(FS-\d{4}-\d{4,})(\/payment|\/details)?$/);
  if (m) {
    const ref = m[1];
    const b = await getBooking(env, ref);
    const t = req.method === 'GET' ? url.searchParams.get('t') : (await req.clone().json().catch(() => ({}))).t;
    if (!b || !safeEqual(t, b.token)) return json({ error: 'Booking not found. Check the link in your email.' }, 404);
    if (!m[2] && req.method === 'GET') return json(publicView(env, b));
    if (m[2] === '/details' && req.method === 'POST') {
      if (['cancelled', 'completed'].includes(b.status)) return json({ error: 'This booking is closed. Message us if something has changed.' }, 400);
      const body = await req.json().catch(() => ({}));
      const x = {};
      for (const k of EXTRA_FIELDS) if (k in body) x[k] = clean(body[k], LONG_FIELDS.includes(k) ? 1000 : 200); // fields not sent are left as they were
      if (x.onsiteMobile && !/^(\+?63|0)9\d{9}$/.test(x.onsiteMobile.replace(/[\s-]/g, ''))) return json({ error: 'Enter the on-site contact’s Philippine mobile number, for example 0917 123 4567.' }, 400);
      if (PIN_RE.test(`${x.access} ${x.accessOther} ${x.instructions}`)) return json({ error: 'Please remove gate codes or PINs. We ask for those on the job day only.' }, 400);
      const first = !b.d.extrasAt;
      const d = { ...b.d, ...x, extrasAt: now() };
      await env.DB.prepare('UPDATE bookings SET details = ?, updated_at = ? WHERE ref = ?').bind(JSON.stringify(d), now(), ref).run();
      const nb = await getBooking(env, ref);
      ctx.waitUntil(Promise.all([alertAdmin(env, nb, first ? 'Access details added' : 'Access details updated', { sms: false }), syncSheet(env, nb, first ? 'Customer added access details and instructions' : 'Customer updated access details and instructions', 0)]));
      return json(publicView(env, nb));
    }
    if (m[2] === '/payment' && req.method === 'POST') {
      if (!['awaiting_payment', 'payment_submitted'].includes(b.status)) return json({ error: 'This booking is not waiting for a payment.' }, 400);
      const body = await req.json().catch(() => ({}));
      const method = ['GCash', 'Bank transfer'].includes(body.method) ? body.method : null;
      const reference = clean(body.reference, 60);
      const amount = Math.round(Number(body.amount) || 0);
      if (!method) return json({ error: 'Choose how you paid.' }, 400);
      if (reference.length < 4) return json({ error: 'Enter the reference number from your GCash or bank receipt.' }, 400);
      if (amount < 1) return json({ error: 'Enter the amount you sent.' }, 400);
      const payer = clean(body.payerName, 100);
      await env.DB.prepare('UPDATE bookings SET status = ?, pay_method = ?, pay_reference = ?, pay_submitted_at = ?, updated_at = ?, admin_note = ? WHERE ref = ?')
        .bind('payment_submitted', method, reference, now(), now(), `Customer says they sent ${peso(amount)} via ${method}${payer ? ` from ${payer}` : ''}.`, ref).run();
      const nb = await getBooking(env, ref);
      ctx.waitUntil(Promise.all([alertAdmin(env, nb, `Payment sent: check ${method} for ${peso(amount)}, ref ${reference}`), syncSheet(env, nb, `Customer says paid via ${method}, ref ${reference}`, amount)]));
      return json(publicView(env, nb));
    }
  }
  return json({ error: 'Not found.' }, 404);
}

async function getBooking(env, ref) {
  const D = await db(env);
  const b = await D.prepare('SELECT * FROM bookings WHERE ref = ?').bind(ref).first();
  if (b) { b.d = JSON.parse(b.details); b.q = JSON.parse(b.quote); b.photos = await photoIds(env, ref); }
  return b;
}
function publicView(env, b) {
  const v = {
    ref: b.ref, status: b.status, statusLabel: statusLabel[b.status], service: b.service_label, date: b.job_date, time: b.job_time,
    name: b.customer_name, barangay: b.barangay, total: b.total, dueNow: b.due_now, payType: b.pay_type, payLabel: PAY_LABEL[b.pay_type] || '',
    paid: b.paid_amount, balance: Math.max(0, b.total - b.paid_amount), lines: b.q.lines, notes: b.q.notes, feeNote: b.q.feeNote || '', estimate: b.q.estimate || 0, payMethod: b.pay_method, payReference: b.pay_reference,
    memberOffer: b.q.memberOffer || null, serviceId: b.service, monthly: !!SERVICES[b.service]?.monthly,
    outdoor: !!SERVICES[b.service]?.outdoor || !!(b.d.cars && b.d.cars.length), business: SERVICES[b.service]?.plan === 'business' || /^office_/.test(b.service),
    extras: Object.fromEntries(EXTRA_FIELDS.map((k) => [k, b.d[k] || ''])), extrasAt: b.d.extrasAt || null, photos: (b.photos || []).map(photoUrl),
  };
  if (b.status === 'awaiting_payment' || b.status === 'payment_submitted') v.payment = paymentDetails(env);
  return v;
}

// ---------- email and alerts ----------
// Returns true when Resend accepted the email.
async function sendEmail(env, { to, subject, html, replyTo }) {
  if (!env.RESEND_API_KEY) { console.log('RESEND_API_KEY not set; email skipped:', subject); return false; }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.FROM_EMAIL || 'FreshStart Cleaning Co. <info@freshstartcleaningqc.com>', to: [to], subject, html, reply_to: replyTo || env.ALERT_EMAIL }),
  });
  if (!res.ok) console.error('Resend error', res.status, await res.text());
  return res.ok;
}
async function sendSms(env, message) {
  if (!env.SEMAPHORE_API_KEY || !env.ALERT_MOBILE) return;
  const form = new URLSearchParams({ apikey: env.SEMAPHORE_API_KEY, number: env.ALERT_MOBILE, message: message.slice(0, 450) });
  if (env.SEMAPHORE_SENDER) form.set('sendername', env.SEMAPHORE_SENDER);
  const res = await fetch('https://api.semaphore.co/api/v4/messages', { method: 'POST', body: form });
  if (!res.ok) console.error('Semaphore error', res.status, await res.text());
}
const fmtDate = (d) => d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-PH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'To be agreed';
const fmtTime = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

function linesTable(b) {
  const rows = b.q.lines.map((l) => `<tr><td style="padding:6px 0;border-top:1px solid #E6EEEA">${esc(l.label)}</td><td style="padding:6px 0;border-top:1px solid #E6EEEA;text-align:right;white-space:nowrap">${esc(peso(l.amount))}</td></tr>`).join('');
  return `<table style="width:100%;border-collapse:collapse;font-size:15px">${rows}<tr><td style="padding:8px 0;border-top:2px solid #0E4F4A"><b>Total</b></td><td style="padding:8px 0;border-top:2px solid #0E4F4A;text-align:right"><b>${esc(peso(b.total))}</b></td></tr></table>`;
}
const feeNote = (b) => (b.q?.feeNote ? `<p style="font-size:14px;color:#4A5F5C;margin:8px 0 0">${esc(b.q.feeNote)}</p>` : '');
function shell(title, inner) {
  return `<!doctype html><html><body style="margin:0;background:#FAF6EF;font-family:Arial,Helvetica,sans-serif;color:#16302D"><div style="max-width:600px;margin:0 auto;padding:24px"><div style="background:#0E4F4A;color:#fff;border-radius:16px 16px 0 0;padding:20px 24px"><img src="https://freshstartcleaningqc.com/email-logo.png" width="258" height="53" alt="FreshStart Cleaning Co." style="display:block;border:0;width:258px;height:53px;margin:0 0 10px"><div style="font-size:15px;color:#BFEADB">${esc(title)}</div></div><div style="background:#fff;border-radius:0 0 16px 16px;padding:24px">${inner}<p style="font-size:13px;color:#4A5F5C;margin-top:24px">FreshStart Cleaning Co. · North Quezon City · Call or Viber 0927 937 3886 · <a href="https://freshstartcleaningqc.com" style="color:#0E4F4A">freshstartcleaningqc.com</a></p></div></div></body></html>`;
}
function jobSummary(b) {
  const d = b.d;
  return `<p style="margin:0 0 4px"><b>Booking number:</b> ${esc(b.ref)}</p>
<p style="margin:0 0 4px"><b>Service:</b> ${esc(b.service_label)}</p>
<p style="margin:0 0 4px"><b>${SERVICES[b.service]?.monthly ? 'First visit' : 'Date and time'}:</b> ${esc(fmtDate(b.job_date))}${b.job_time ? `, ${esc(fmtTime(b.job_time))}` : ''}</p>
${offerText(b) ? `<p style="margin:0 0 4px"><b>Member offer:</b> ${esc(offerText(b))}${esc(offerWorth(b))}</p>` : ''}
<p style="margin:0 0 4px"><b>Address:</b> ${esc([d.street, d.subdivision, b.barangay, cityOf(b.barangay)].filter(Boolean).join(', '))}</p>
<p style="margin:0 0 16px"><b>Contact:</b> ${esc(b.customer_name)}, ${esc(b.mobile)}</p>`;
}
// Invitation to add the optional access details and instructions on the booking page.
function extrasBlock(env, b) {
  if (b.d?.extrasAt) return '';
  const link = `${site(env)}/booking/?ref=${b.ref}&t=${b.token}#details`;
  return `<div style="border:1px solid #D6E2DD;border-radius:12px;padding:16px;margin:16px 0"><p style="margin:0 0 10px">Help our crew arrive ready: how to get in, parking, pets, photos and anything to focus on.</p><a href="${link}" style="display:inline-block;background:#FF9A5C;color:#16302D;text-decoration:none;font-weight:bold;border-radius:99px;padding:12px 20px">Add access details and instructions (2 minutes)</a></div>`;
}
// Thank-you email, sent once after a one-time home job is done. It never offers a plan:
// one-time cleaning and plans are sold separately.
async function emailCustomerThanks(env, b) {
  if (!thanksApplies(b.service)) return;
  return sendEmail(env, { to: b.email, subject: 'Thanks for choosing FreshStart', html: shell('Thank you', `<p>Hi ${esc(b.customer_name)},</p><p>Thank you for having us. If we missed anything, reply to this email within 48 hours and we'll come back to re-clean it for free.</p><p style="font-size:13px;color:#4A5F5C">Booking ${esc(b.ref)}, ${esc(b.service_label)}.</p>`) });
}
async function markThanksSent(env, ref) {
  const nb = await getBooking(env, ref);
  if (!nb) return;
  await env.DB.prepare('UPDATE bookings SET details = ? WHERE ref = ?').bind(JSON.stringify({ ...nb.d, upsellSentAt: now() }), ref).run();
}
async function emailCustomerNew(env, b) {
  const link = `${site(env)}/booking/?ref=${b.ref}&t=${b.token}`;
  if (b.status === 'quote_requested') {
    return sendEmail(env, { to: b.email, subject: `We got your quote request ${b.ref}`, html: shell('Quote request received', `<p>Hi ${esc(b.customer_name)},</p><p>Thanks for your request. We'll reply with a fixed price, usually within the hour on weekdays between 7 AM and 9 PM. Photos help us quote faster: add them on your request page below, or send them on Messenger or Viber (0927 937 3886).</p>${jobSummary(b)}${b.q.estimate ? `<p><b>Estimate: ${esc(peso(b.q.estimate))}</b>. We confirm the final price once we see your photos.</p>` : ''}${extrasBlock(env, b)}<p><a href="${link}" style="color:#0E4F4A">View your request</a></p>`) });
  }
  const p = paymentDetails(env);
  const payBlock = `<div style="background:#E3F1EC;border-radius:12px;padding:16px;margin:16px 0"><p style="margin:0 0 8px"><b>Pay ${esc(peso(b.due_now))} now</b> (${esc(PAY_LABEL[b.pay_type] || '')}) to:</p>${p.gcashNumber ? `<p style="margin:0 0 4px">GCash: <b>${esc(p.gcashNumber)}</b> (${esc(p.gcashName)})</p>` : ''}${p.bankAccountNumber ? `<p style="margin:0">${esc(p.bankName)}: <b>${esc(p.bankAccountNumber)}</b> (${esc(p.bankAccountName)})</p>` : ''}</div><p>Then enter your GCash or bank reference number on <a href="${link}" style="color:#0E4F4A">your booking page</a>. We check every payment and send your confirmation as soon as it's verified.</p>`;
  return sendEmail(env, { to: b.email, subject: `Booking ${b.ref}: please pay ${peso(b.due_now)} to confirm`, html: shell('Booking received: payment needed', `<p>Hi ${esc(b.customer_name)},</p><p>Thanks for booking with FreshStart. Your date is held for 24 hours while we wait for your payment.</p>${jobSummary(b)}${linesTable(b)}${feeNote(b)}${payBlock}${extrasBlock(env, b)}<p style="font-size:13px;color:#4A5F5C">Cancel or move your booking free up to 24 hours before. Later cancellations cost ₱300.</p>`) });
}
// Sends the booking confirmation (with the payment acknowledgment) and records the result for /admin.
async function sendConfirmation(env, b, receivedNow) {
  let ok = false;
  try { ok = !!(await emailCustomerConfirmed(env, b, receivedNow)); } catch (e) { console.error('Confirmation email failed', e); }
  const nb = await getBooking(env, b.ref);
  await env.DB.prepare('UPDATE bookings SET details = ? WHERE ref = ?').bind(JSON.stringify({ ...nb.d, confirmEmail: { at: now(), ok } }), b.ref).run();
  return getBooking(env, b.ref);
}
async function emailCustomerConfirmed(env, b, receivedNow) {
  const link = `${site(env)}/booking/?ref=${b.ref}&t=${b.token}`;
  const balance = Math.max(0, b.total - b.paid_amount);
  const paidText = SERVICES[b.service]?.monthly && !(b.q.months > 1) ? (b.q.firstFee ? 'First month and first-visit fee paid' : 'First month paid') : 'Paid in full';
  const ack = `<div style="border:1px solid #D6E2DD;border-radius:12px;padding:16px;margin:16px 0"><p style="margin:0 0 6px;font-size:13px;color:#4A5F5C;text-transform:uppercase;letter-spacing:.05em">Payment acknowledgment</p><p style="margin:0 0 4px">Received: <b>${esc(peso(receivedNow))}</b> via ${esc(b.pay_method || 'GCash/bank transfer')}${b.pay_reference ? `, ref ${esc(b.pay_reference)}` : ''}</p><p style="margin:0 0 4px">Date received: ${esc(fmtDate((b.pay_confirmed_at || now()).slice(0, 10)))}</p><p style="margin:0 0 4px">Total paid so far: ${esc(peso(b.paid_amount))} of ${esc(peso(b.total))}</p><p style="margin:0"><b>${balance ? `Balance due on the day: ${esc(peso(balance))}` : paidText}</b></p><p style="margin:10px 0 0;font-size:12px;color:#4A5F5C">This is an acknowledgment of payment.</p></div>`;
  const done = b.status === 'completed';
  return sendEmail(env, { to: b.email, subject: done ? `Receipt for ${b.ref}: paid in full` : `Confirmed: ${b.ref} on ${fmtDate(b.job_date)}`, html: shell(done ? 'Paid in full, thank you' : 'Your booking is confirmed', `<p>Hi ${esc(b.customer_name)},</p><p>${done ? 'Thank you! We received your final payment.' : `Your payment is verified and your booking is confirmed. We'll contact you before we arrive.`}</p>${jobSummary(b)}${linesTable(b)}${done ? '' : feeNote(b)}${ack}${done ? '' : extrasBlock(env, b)}${done ? '' : `<p>If you use a gate code or lockbox, please send it on the job day only, on Viber or Messenger. Need to change something? Message us on Viber at 0927 937 3886 or reply to this email.</p>`}<p><a href="${link}" style="color:#0E4F4A">View your booking</a></p>`) });
}
async function alertAdmin(env, b, headline, { sms = true } = {}) {
  const d = b.d;
  const rows = [
    ['Booking', b.ref], ['Status', statusLabel[b.status]], ['Service', b.service_label], ['Member offer', offerText(b) && offerText(b) + offerWorth(b)], ['Date', `${fmtDate(b.job_date)} ${fmtTime(b.job_time)}`],
    ...(b.q.quoteOnly ? [['Price', b.q.estimate ? `Estimate ${peso(b.q.estimate)}, please confirm` : 'Needs your quote']] : [['Total', peso(b.total)], ['Due now', `${peso(b.due_now)} (${PAY_LABEL[b.pay_type] || 'quote'})`]]), ['Payment ref', b.pay_reference ? `${b.pay_method}: ${b.pay_reference}` : '—'],
    ['Contact', `${b.customer_name}, ${b.mobile}, ${b.email}`], ['Address', [d.street, d.subdivision, b.barangay, d.landmark && `near ${d.landmark}`].filter(Boolean).join(', ')],
    ['Property', [d.propertyType, d.sqm && `${d.sqm} sqm`, d.floors && `${d.floors} floor(s)`, d.bedrooms && `${d.bedrooms} bedroom(s)`, d.bathrooms && `${d.bathrooms} bathroom(s)`, d.condition].filter(Boolean).join(', ')],
    ['To haul', junkText(d)],
    ['Someone home', d.someoneHome], ['On-site contact', [d.onsiteName, d.onsiteMobile].filter(Boolean).join(', ')], ['Access', [d.access, d.accessOther].filter(Boolean).join('. ')],
    ['Building rules', d.buildingRules], ['Parking', d.parking], ['Water/power', d.utilities], ['Pets', d.pets], ['Focus on', d.focus], ['Do not touch', d.avoid], ['Instructions', d.instructions], ['Company', d.company], ['Heard from', d.heardFrom], ['Source', sourceText(d)], ['Details added', d.extrasAt && manila(d.extrasAt)], ['Notes', b.admin_note],
  ].filter((r) => r[1]);
  const html = shell(headline, `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:5px 8px 5px 0;vertical-align:top;color:#4A5F5C;white-space:nowrap">${esc(k)}</td><td style="padding:5px 0">${esc(v)}</td></tr>`).join('')}</table>${photoLinks(env, b)}<h3 style="font-size:15px">Price</h3>${b.q.quoteOnly ? [...b.q.lines.map((l) => `${l.label}: ${peso(l.amount)}`), ...(b.q.notes || [])].map((n) => `<p style="margin:0 0 6px">${esc(n)}</p>`).join('') || '<p>Needs your quote.</p>' : linesTable(b) + feeNote(b)}<p><a href="${site(env)}/admin/booking/${b.ref}" style="color:#0E4F4A;font-weight:bold">Open in admin</a></p>`);
  const jobs = [];
  if (env.ALERT_EMAIL) jobs.push(sendEmail(env, { to: env.ALERT_EMAIL, subject: `${headline}: ${b.ref} ${b.service_label}`, html, replyTo: b.email }));
  if (sms) jobs.push(sendSms(env, `FreshStart ${headline}: ${b.ref} ${b.service_label}, ${fmtDate(b.job_date)} ${fmtTime(b.job_time)}, ${b.customer_name} ${b.mobile}. ${b.q.quoteOnly ? (b.q.estimate ? `Estimate ${peso(b.q.estimate)}, confirm it` : 'Needs your quote') : `Due now ${peso(b.due_now)}`}. ${site(env)}/admin/booking/${b.ref}`));
  await Promise.all(jobs);
}

// ---------- admin ----------
function unauthorized() { return new Response('Login required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="FreshStart admin", charset="UTF-8"' } }); }
function authed(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const h = req.headers.get('Authorization') || '';
  if (!h.startsWith('Basic ')) return false;
  let user = '', pass = '';
  try { [user, pass] = atob(h.slice(6)).split(/:(.*)/s); } catch { return false; }
  return user === 'admin' && safeEqual(pass, env.ADMIN_PASSWORD);
}
const adminPage = (title, inner) => new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" content="#0E4F4A"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="FS Bookings"><link rel="icon" href="/favicon.svg"><title>${esc(title)}</title><style>
body{font-family:system-ui,Arial,sans-serif;margin:0;background:#F3F6F4;color:#16302D}header{background:#0E4F4A;color:#fff;padding:14px 20px;font-weight:700}header a{color:#BFEADB;margin-left:16px;font-weight:600}main{max-width:1100px;margin:0 auto;padding:16px}
table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;font-size:14px}th,td{padding:9px 10px;border-top:1px solid #D6E2DD;text-align:left;vertical-align:top}th{background:#E3F1EC;font-size:12px}
.card{background:#fff;border-radius:12px;padding:16px;margin:12px 0}.pill{display:inline-block;padding:2px 10px;border-radius:99px;font-size:12px;font-weight:700;background:#E3F1EC}.s-payment_submitted{background:#FFD9C2}.s-awaiting_payment{background:#FFF1C2}.s-confirmed{background:#BFEADB}.s-cancelled{background:#eee}.s-quote_requested{background:#D9E6FF}
button,.btn{background:#0E4F4A;color:#fff;border:0;border-radius:99px;padding:10px 18px;font-weight:700;cursor:pointer;font-size:14px}.btn2{background:#fff;color:#9C3F14;border:1px solid #9C3F14}input,textarea{font:inherit;padding:8px;border:1px solid #D6E2DD;border-radius:8px}a{color:#0E4F4A}dl{display:grid;grid-template-columns:180px 1fr;gap:6px 12px;margin:0}.filters a{display:inline-block;margin:4px 12px 4px 0}
@media(max-width:700px){main{padding:10px}table.list,table.list tbody,table.list tr,table.list td{display:block;width:100%;box-sizing:border-box}table.list tr:first-child{display:none}table.list tr{background:#fff;border-radius:12px;margin:0 0 10px;padding:8px 4px;box-shadow:0 0 0 1px #D6E2DD}table.list td{border:0;padding:3px 10px}table.list{background:none}dl{grid-template-columns:1fr}dt{font-weight:700;margin-top:6px}form.inline{display:flex}form.inline input,form.inline select{width:100%!important}button,.btn{width:100%;padding:14px}}dt{color:#4A5F5C}form.inline{display:inline-flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 12px 6px 0}
</style></head><body><header>FreshStart bookings <a href="/admin">All bookings</a><a href="/admin/dispatch">Dispatch</a><a href="/admin/crew">Crew</a></header><main>${inner}</main></body></html>`, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

const listOffer = (b) => { try { return !!JSON.parse(b.quote).memberOffer; } catch { return false; } };
async function admin(req, env, ctx, url) {
  if (!env.ADMIN_PASSWORD) return new Response('Set the ADMIN_PASSWORD secret in Cloudflare first.', { status: 503 });
  if (!authed(req, env)) return unauthorized();
  const D = await db(env);
  const path = url.pathname.replace(/\/+$/, '') || '/admin';
  const appPage = await adminApp(req, env, ctx, url, path); // Crew, Dispatch, visits and map pin
  if (appPage) return appPage;
  if (path === '/admin') {
    const f = url.searchParams.get('status');
    const rows = (await (f ? D.prepare('SELECT * FROM bookings WHERE status = ? ORDER BY id DESC LIMIT 300').bind(f) : D.prepare('SELECT * FROM bookings ORDER BY id DESC LIMIT 300')).all()).results;
    const filters = ['', ...Object.keys(statusLabel)].map((s) => `<a href="/admin${s ? `?status=${s}` : ''}" style="margin-right:12px">${s ? esc(statusLabel[s]) : 'All'}</a>`).join('');
    return adminPage('Bookings', `<p class="filters">${filters}</p><form method="post" action="/admin/sync" style="margin:0 0 12px"><button class="btn2" style="color:#0E4F4A;border-color:#0E4F4A">Send all bookings to the Google Sheet</button></form><table class="list"><tr><th>Booking</th><th>Status</th><th>Service</th><th>Job date</th><th>Customer</th><th>Area</th><th>Total</th><th>Due now</th><th>Paid</th><th>Payment ref</th></tr>${rows.map((b) => `<tr><td><a href="/admin/booking/${esc(b.ref)}"><b>${esc(b.ref)}</b></a><br><small>${esc(manila(b.created_at))}</small></td><td><span class="pill s-${esc(b.status)}">${esc(statusLabel[b.status])}</span></td><td>${esc(b.service_label)}${listOffer(b) ? `<br><small><b>${esc(MEMBER_OFFER.label)}</b></small>` : ''}</td><td>${esc(fmtDate(b.job_date))}<br>${esc(fmtTime(b.job_time))}</td><td>${esc(b.customer_name)}<br><small>${esc(b.mobile)}</small></td><td>${esc(b.barangay)}</td><td>${esc(peso(b.total))}</td><td>${esc(peso(b.due_now))}</td><td>${esc(peso(b.paid_amount))}</td><td>${esc(b.pay_method || '')} ${esc(b.pay_reference || '')}</td></tr>`).join('') || '<tr><td colspan="10">No bookings yet.</td></tr>'}</table>`);
  }
  if (path === '/admin/sync' && req.method === 'POST') {
    const all = (await D.prepare('SELECT * FROM bookings ORDER BY id').all()).results.map((b) => { b.d = JSON.parse(b.details); b.q = JSON.parse(b.quote); return b; });
    const ok = await postSheet(env, { rows: all.map(sheetRow) });
    return adminPage('Google Sheet', `<div class="card">${ok ? `Sent ${all.length} booking(s) to the Google Sheet.` : 'The Google Sheet is not connected yet, or it did not answer. Check SHEET_WEBHOOK_URL and SHEET_TOKEN.'}</div><p><a href="/admin">Back to bookings</a></p>`);
  }
  const m = path.match(/^\/admin\/booking\/(FS-\d{4}-\d{4,})(\/(confirm|complete|reopen|cancel|note|thanks|resend))?$/);
  if (!m) return new Response('Not found', { status: 404 });
  const ref = m[1];
  let b = await getBooking(env, ref);
  if (!b) return new Response('Not found', { status: 404 });
  if (m[3]) {
    if (req.method !== 'POST') return new Response('Use the buttons on the booking page.', { status: 405 });
    const origin = req.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('Bad origin', { status: 403 });
    const form = /form/.test(req.headers.get('content-type') || '') ? await req.formData() : new FormData();
    const amount = Math.round(Number(form.get('amount')) || 0);
    if (m[3] === 'confirm') {
      if (amount < 1) return new Response('Enter the amount you received.', { status: 400 });
      const paid = b.paid_amount + amount;
      await D.prepare('UPDATE bookings SET status = ?, paid_amount = ?, pay_confirmed_at = ?, updated_at = ?, pay_method = COALESCE(?, pay_method), pay_reference = COALESCE(?, pay_reference) WHERE ref = ?')
        .bind('confirmed', paid, now(), now(), clean(form.get('method'), 30) || null, clean(form.get('reference'), 60) || null, ref).run();
      b = await getBooking(env, ref);
      await ensureVisit(env, b);
      // Paid in full or not, the booking is now confirmed: the customer gets the confirmation right away.
      // "Completed" is set only when the job is done.
      b = await sendConfirmation(env, b, amount);
      ctx.waitUntil(syncSheet(env, b, `Payment verified, booking confirmed${b.d.confirmEmail.ok ? '' : ' (confirmation email NOT sent)'}`, amount));
    } else if (m[3] === 'resend') {
      if (!['confirmed', 'completed'].includes(b.status) || !b.paid_amount) return new Response('Only for paid bookings.', { status: 400 });
      // Older paid-in-full bookings were marked completed before the visit: put them back to confirmed.
      if (b.status === 'completed' && !b.d.doneAt && b.job_date >= manilaToday()) {
        await D.prepare('UPDATE bookings SET status = ?, updated_at = ? WHERE ref = ?').bind('confirmed', now(), ref).run();
        b = await getBooking(env, ref);
      }
      b = await sendConfirmation(env, b, b.paid_amount);
      ctx.waitUntil(syncSheet(env, b, b.d.confirmEmail.ok ? 'Confirmation emailed again' : 'Confirmation email NOT sent', 0));
    } else if (m[3] === 'complete') {
      const received = amount || Math.max(0, b.total - b.paid_amount);
      await D.prepare('UPDATE bookings SET status = ?, paid_amount = ?, details = ?, updated_at = ? WHERE ref = ?').bind('completed', b.paid_amount + received, JSON.stringify({ ...b.d, doneAt: now() }), now(), ref).run();
      b = await getBooking(env, ref);
      await ensureVisit(env, b);
      // The job is done: receipt if a balance was paid, then the thank-you (one-time home jobs).
      const thanks = thanksApplies(b.service) && !b.d.upsellSentAt;
      ctx.waitUntil(Promise.all([received ? emailCustomerConfirmed(env, b, received) : null, syncSheet(env, b, received ? 'Balance received, paid in full' : 'Job done', received),
        thanks ? emailCustomerThanks(env, b).then(() => markThanksSent(env, ref)) : null]));
    } else if (m[3] === 'reopen') {
      // A plan marked finished too early goes back to confirmed. Payments and visits stay as they are, and no email is sent.
      if (b.status !== 'completed' || !SERVICES[b.service]?.monthly) return new Response('Only for finished plans.', { status: 400 });
      const { doneAt, ...details } = b.d;
      await D.prepare('UPDATE bookings SET status = ?, details = ?, updated_at = ?, admin_note = COALESCE(admin_note, \'\') || ? WHERE ref = ?').bind('confirmed', JSON.stringify(details), now(), ` Plan reopened ${manilaToday()}.`, ref).run();
      ctx.waitUntil(getBooking(env, ref).then((nb) => syncSheet(env, nb, 'Plan reopened', 0)));
    } else if (m[3] === 'thanks') {
      if (b.status !== 'completed' || !thanksApplies(b.service)) return new Response('Only for completed one-time home bookings.', { status: 400 });
      await emailCustomerThanks(env, b);
      await markThanksSent(env, ref);
      ctx.waitUntil(getBooking(env, ref).then((nb) => syncSheet(env, nb, 'Job done: thank-you emailed', 0)));
    } else if (m[3] === 'cancel') {
      await D.prepare('UPDATE bookings SET status = ?, updated_at = ?, admin_note = COALESCE(admin_note, \'\') || ? WHERE ref = ?').bind('cancelled', now(), ` Cancelled ${now().slice(0, 10)}.`, ref).run();
      ctx.waitUntil(getBooking(env, ref).then((nb) => syncSheet(env, nb, 'Cancelled', 0)));
    } else if (m[3] === 'note') {
      await D.prepare('UPDATE bookings SET admin_note = ?, updated_at = ? WHERE ref = ?').bind(clean(form.get('note'), 1000), now(), ref).run();
    }
    return Response.redirect(`${url.origin}/admin/booking/${ref}`, 303);
  }
  const d = b.d;
  const field = (k, v) => v ? `<dt>${esc(k)}</dt><dd style="margin:0">${esc(v)}</dd>` : '';
  const balance = Math.max(0, b.total - b.paid_amount);
  const actions = [];
  if (['awaiting_payment', 'payment_submitted'].includes(b.status)) actions.push(`<form class="inline" method="post" action="/admin/booking/${esc(ref)}/confirm"><b>Payment checked in GCash/bank app?</b> Amount received ₱<input name="amount" type="number" min="1" value="${b.due_now}" style="width:110px"><input name="reference" placeholder="Reference no." value="${esc(b.pay_reference || '')}" style="width:150px"><select name="method"><option ${b.pay_method === 'GCash' ? 'selected' : ''}>GCash</option><option ${b.pay_method === 'Bank transfer' ? 'selected' : ''}>Bank transfer</option></select><button>Mark as paid and confirm</button></form>`);
  if (b.status === 'confirmed' && balance) actions.push(`<form class="inline" method="post" action="/admin/booking/${esc(ref)}/complete">Balance received ₱<input name="amount" type="number" min="1" value="${balance}" style="width:110px"><button>Mark balance paid</button></form>`);
  if (b.status === 'confirmed' && !balance) actions.push(`<form class="inline" method="post" action="/admin/booking/${esc(ref)}/complete" onsubmit="return confirm('Mark ${esc(ref)} as finished?')"><b>Paid in full.</b> ${SERVICES[b.service]?.monthly ? 'Click only when the whole plan is finished.' : 'Click after the visit.'} <button>${SERVICES[b.service]?.monthly ? 'Mark plan finished' : 'Mark job done'}</button></form>`);
  if (b.status === 'completed' && SERVICES[b.service]?.monthly) actions.push(`<form class="inline" method="post" action="/admin/booking/${esc(ref)}/reopen" onsubmit="return confirm('Reopen the plan for ${esc(ref)}?')"><b>Plan still running?</b> Payments and visits stay the same. No email is sent. <button>Reopen plan</button></form>`);
  if (['confirmed', 'completed'].includes(b.status) && b.paid_amount) {
    const ce = d.confirmEmail;
    actions.push(`<form class="inline" method="post" action="/admin/booking/${esc(ref)}/resend" onsubmit="return confirm('Email the confirmation to ${esc(b.email).replace(/'/g, '')}?')"><span>${ce ? (ce.ok ? `Confirmation emailed to ${esc(b.email)} on ${esc(manila(ce.at))}.` : `<b style="color:#B3261E">The confirmation email to ${esc(b.email)} was NOT sent.</b>`) : `Confirmation email: ${esc(b.email)}`}</span> <button class="btn2" style="color:#0E4F4A;border-color:#0E4F4A">${ce && !ce.ok ? 'Try again' : 'Send confirmation again'}</button></form>`);
  }
  if (b.status === 'completed' && thanksApplies(b.service) && !d.upsellSentAt) actions.push(`<form class="inline" method="post" action="/admin/booking/${esc(ref)}/thanks"><b>Job done?</b><button>Send thank-you</button></form>`);
  if (b.status === 'completed' && d.upsellSentAt) actions.push(`<span style="font-size:13px;color:#4A5F5C">Thank-you emailed ${esc(manila(d.upsellSentAt))}.</span>`);
  if (!['cancelled', 'completed'].includes(b.status)) actions.push(`<form class="inline" method="post" action="/admin/booking/${esc(ref)}/cancel" onsubmit="return confirm('Cancel ${esc(ref)}?')"><button class="btn2">Cancel booking</button></form>`);
  return adminPage(ref, `<h1 style="margin:8px 0">${esc(ref)} <span class="pill s-${esc(b.status)}">${esc(statusLabel[b.status])}</span></h1>
<div class="card">${actions.join('') || 'No actions.'}<p style="font-size:13px;color:#4A5F5C;margin:8px 0 0">Always check the payment in the GCash or bank app before marking it paid, never from a screenshot alone. Confirming emails the customer their confirmation and payment acknowledgment.</p></div>
<div class="card"><dl>${field('Service', b.service_label)}${field('Member offer', offerText(b) && offerText(b) + offerWorth(b))}${field('Date and time', `${fmtDate(b.job_date)} ${fmtTime(b.job_time)}`)}${field('Total', peso(b.total))}${field('Due now', `${peso(b.due_now)} (${PAY_LABEL[b.pay_type] || 'quote request'})`)}${field('Paid', peso(b.paid_amount))}${field('Balance', peso(balance))}${field('Payment', [b.pay_method, b.pay_reference].filter(Boolean).join(' · '))}${field('Notes', b.admin_note)}</dl></div>
<div class="card"><dl>${field('Contact person', b.customer_name)}${field('Mobile', b.mobile)}${field('Email', b.email)}${field('Company', d.company)}${field('Address', [d.street, d.subdivision, b.barangay, cityOf(b.barangay)].filter(Boolean).join(', '))}${field('Landmark', d.landmark)}${field('Property', [d.propertyType, d.sqm && `${d.sqm} sqm`, d.floors && `${d.floors} floor(s)`, d.bedrooms && `${d.bedrooms} bedroom(s)`, d.bathrooms && `${d.bathrooms} bathroom(s)`].filter(Boolean).join(', '))}${field('To haul', junkText(d))}${field('Condition', d.condition)}${field('Someone home', d.someoneHome)}${field('On-site contact', [d.onsiteName, d.onsiteMobile].filter(Boolean).join(', '))}${field('How to get in', [d.access, d.accessOther].filter(Boolean).join('. '))}${field('Building rules', d.buildingRules)}${field('Parking', d.parking)}${field('Water and power', d.utilities)}${field('Pets', d.pets)}${field('Focus on', d.focus)}${field('Do not touch', d.avoid)}${field('Instructions', d.instructions)}${field('Heard about us', d.heardFrom)}${field('Source', sourceText(d))}${field('Details added by customer', d.extrasAt && manila(d.extrasAt))}</dl></div>
${b.photos.length ? `<div class="card"><h3 style="margin-top:0">Customer photos</h3>${photoGrid(env, b)}</div>` : ''}
${await adminVisitsCard(env, b)}
<div class="card"><h3 style="margin-top:0">Price</h3>${linesTable(b)}${(b.q.notes || []).map((n) => `<p>${esc(n)}</p>`).join('')}</div>
<div class="card"><form method="post" action="/admin/booking/${esc(ref)}/note"><b>Internal note</b><br><textarea name="note" rows="3" style="width:100%">${esc(b.admin_note || '')}</textarea><br><button>Save note</button></form></div>
<p><small>Created ${esc(b.created_at)} · Customer link: <a href="/booking/?ref=${esc(ref)}&t=${esc(b.token)}">booking page</a></small></p>`);
}

// ---------- Google Sheet log ----------
const manila = (iso) => iso ? new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '';
// A leading apostrophe keeps numbers like 0917... and payment references as text in Sheets.
const asText = (v) => (v ? `'${v}` : '');
function sheetRow(b) {
  const d = b.d || {};
  return [b.ref, statusLabel[b.status] || b.status, manila(b.created_at), b.service_label, b.job_date || '', fmtTime(b.job_time), b.customer_name, asText(b.mobile), b.email,
    b.barangay, [d.street, d.subdivision].filter(Boolean).join(', '), b.total, b.due_now, b.paid_amount, Math.max(0, b.total - b.paid_amount),
    b.pay_method || '', asText(b.pay_reference), manila(b.pay_confirmed_at), (b.q?.lines || []).map((l) => `${l.label}: ${peso(l.amount)}`).join('; '), b.admin_note || '', manila(b.updated_at),
    offerText(b), extrasSummary(d), sourceText(d)];
}
async function postSheet(env, payload) {
  if (!env.SHEET_WEBHOOK_URL || !env.SHEET_TOKEN) return false;
  try {
    const res = await fetch(env.SHEET_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: env.SHEET_TOKEN, ...payload }), redirect: 'follow' });
    const txt = await res.text();
    if (!res.ok || !txt.includes('"ok":true')) { console.error('Sheet sync failed', res.status, txt.slice(0, 300)); return false; }
    return true;
  } catch (e) { console.error('Sheet sync error', e); return false; }
}
function syncSheet(env, b, event, amount) {
  if (!b) return Promise.resolve();
  return postSheet(env, { rows: [sheetRow(b)], log: [manila(now()), b.ref, event, amount || 0, b.customer_name, b.service_label, b.total, b.paid_amount] });
}

// ---------- forward mail received at info@ to a phone inbox ----------
function b64ToBytes(s) { const bin = atob(s); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }
async function verifySvix(req, body, secret) {
  const id = req.headers.get('svix-id'), ts = req.headers.get('svix-timestamp'), sig = req.headers.get('svix-signature');
  if (!id || !ts || !sig || !secret) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', b64ToBytes(secret.replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  const expected = btoa(String.fromCharCode(...mac));
  return sig.split(' ').some((s) => safeEqual(s.split(',')[1], expected));
}
async function inbound(req, env, ctx) {
  const body = await req.text();
  if (!(await verifySvix(req, body, env.RESEND_WEBHOOK_SECRET))) return json({ error: 'bad signature' }, 401);
  const ev = JSON.parse(body);
  if (ev.type !== 'email.received' || !env.FORWARD_TO) return json({ ok: true });
  ctx.waitUntil((async () => {
    const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(ev.data.email_id)}`, { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } });
    if (!res.ok) { console.error('Could not read received email', res.status, await res.text()); return; }
    const m = await res.json();
    const from = Array.isArray(m.from) ? m.from[0] : m.from;
    const to = (Array.isArray(m.to) ? m.to : [m.to]).join(', ');
    const head = `<div style="font:13px Arial,sans-serif;color:#4A5F5C;border-bottom:1px solid #D6E2DD;padding:0 0 8px;margin:0 0 12px">Received at ${esc(to)} from ${esc(from)}. Reply to answer the sender.${m.attachments?.length ? ` ${m.attachments.length} attachment(s): open the Resend inbox to see them.` : ''}</div>`;
    const out = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.FROM_EMAIL || 'FreshStart Cleaning Co. <info@freshstartcleaningqc.com>', to: env.FORWARD_TO.split(',').map((s) => s.trim()).filter(Boolean), reply_to: from, subject: `[info@] ${m.subject || '(no subject)'}`, html: head + (m.html || `<pre style="white-space:pre-wrap">${esc(m.text || '')}</pre>`), text: m.text || undefined }),
    });
    if (!out.ok) console.error('Forward failed', out.status, await out.text());
  })());
  return json({ ok: true });
}

// Shared with worker/app.js (customer app, crew app, dispatch).
export { json, esc, clean, now, manilaToday, safeEqual, token, site, getBooking, publicView, sendEmail, shell, alertAdmin, fmtDate, fmtTime, adminPage, db, statusLabel };
