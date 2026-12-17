// Customer photos of the place to be cleaned, stored with the booking in D1.
//   POST   /api/bookings/<ref>/photos          add one photo (raw JPEG body, header X-Booking-Token)
//   POST   /api/bookings/<ref>/photos/done     tell the office that photos were added (one email)
//   DELETE /api/bookings/<ref>/photos/<id>     remove one photo
//   GET    /api/photos/<id>                    the picture; the id is a random 128-bit key
//
// Phones shrink photos before sending (src/lib/photos.ts), which also removes the GPS location that
// phones hide in picture files. Photos are deleted 6 months after upload (see the privacy notice).
import { json, esc, now, safeEqual, token, site, getBooking, alertAdmin, db } from './index.js';

export const MAX_PHOTOS = 8;
const MAX_BYTES = 1_200_000; // D1 rows hold up to 2 MB
const KEEP_DAYS = 183;

export const photoUrl = (id) => `/api/photos/${id}`;
export async function photoIds(env, ref) {
  return (await env.DB.prepare('SELECT id FROM booking_photos WHERE booking_ref = ? ORDER BY created_at, id').bind(ref).all()).results.map((r) => r.id);
}
async function purgeOld(env) {
  await env.DB.prepare('DELETE FROM booking_photos WHERE created_at < ?').bind(new Date(Date.now() - KEEP_DAYS * 864e5).toISOString()).run();
}

// Returns a Response, or null when the path is not a photo path.
export async function photosApi(req, env, ctx, path) {
  let m = path.match(/^\/api\/photos\/([0-9a-f]{32})$/);
  if (m) {
    if (req.method !== 'GET') return json({ error: 'Not found.' }, 404);
    const row = await (await db(env)).prepare('SELECT data FROM booking_photos WHERE id = ?').bind(m[1]).first();
    if (!row) return new Response('Not found', { status: 404 });
    return new Response(new Uint8Array(row.data), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', 'content-security-policy': "default-src 'none'" } });
  }
  m = path.match(/^\/api\/bookings\/(FS-\d{4}-\d{4,})\/photos(?:\/(done|[0-9a-f]{32}))?$/);
  if (!m) return null;
  const [, ref, what] = m;
  const b = await getBooking(env, ref);
  if (!b || !safeEqual(req.headers.get('X-Booking-Token'), b.token)) return json({ error: 'Booking not found. Check the link in your email.' }, 404);
  if (['cancelled', 'completed'].includes(b.status)) return json({ error: 'This booking is closed. Message us if something has changed.' }, 400);

  if (what === 'done' && req.method === 'POST') {
    if (b.photos.length) ctx.waitUntil(alertAdmin(env, b, `Photos added (${b.photos.length})`, { sms: false }));
    return json({ photos: b.photos.map(photoUrl) });
  }
  if (what && req.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM booking_photos WHERE id = ? AND booking_ref = ?').bind(what, ref).run();
    return json({ photos: (await photoIds(env, ref)).map(photoUrl) });
  }
  if (!what && req.method === 'POST') {
    if (b.photos.length >= MAX_PHOTOS) return json({ error: `You can add up to ${MAX_PHOTOS} photos. Remove one first.` }, 400);
    if (Number(req.headers.get('content-length')) > MAX_BYTES) return json({ error: 'That photo is too large. Please try another one.' }, 413);
    const buf = new Uint8Array(await req.arrayBuffer());
    if (buf.length > MAX_BYTES) return json({ error: 'That photo is too large. Please try another one.' }, 413);
    if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return json({ error: 'We could not read that photo. Please try another one.' }, 400);
    await env.DB.prepare('INSERT INTO booking_photos (id, booking_ref, created_at, data) VALUES (?, ?, ?, ?)').bind(token(), ref, now(), buf).run();
    ctx.waitUntil(purgeOld(env));
    return json({ photos: (await photoIds(env, ref)).map(photoUrl) });
  }
  return json({ error: 'Not found.' }, 404);
}

// Thumbnails for the admin booking page (each opens full size).
export const photoGrid = (env, b) => (b.photos?.length
  ? `<div style="display:flex;flex-wrap:wrap;gap:8px">${b.photos.map((id, i) => `<a href="${esc(photoUrl(id))}" target="_blank" rel="noopener"><img src="${esc(photoUrl(id))}" alt="Customer photo ${i + 1}" loading="lazy" style="width:150px;height:150px;object-fit:cover;border-radius:10px;display:block"></a>`).join('')}</div>` : '');
// Text links for the office email.
export const photoLinks = (env, b) => (b.photos?.length ? `<p>${b.photos.map((id, i) => `<a href="${site(env)}${photoUrl(id)}" style="color:#0E4F4A">Photo ${i + 1}</a>`).join(' · ')}</p>` : '');
