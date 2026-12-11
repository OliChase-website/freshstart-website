// FreshStart customer app: storage, API calls and small helpers shared by every /app/ screen.
// Shapes follow docs/app-spec.md.
import biz from '../data/business.json';

export type CrewPublic = { firstName: string; initial: string; photo: string | null };
export type VisitSummary = { id: number; date: string; time: string; stage: string; stageLabel: string; crew: CrewPublic[] };
export type BookingSummary = {
  ref: string; token: string; status: string; statusLabel: string; service: string; date: string | null; time: string | null;
  total: number; balance: number; monthly: boolean; next: VisitSummary | null; live: boolean;
};
export type Live = {
  visitId: number; date: string; time: string; stage: string; stageLabel: string;
  timeline: { stage: string; label: string; at: string | null }[];
  crew: CrewPublic[];
  crewLocation: { lat: number; lng: number; accuracy?: number; heading?: number | null; at: string } | null;
  destination: { lat: number; lng: number } | null;
  etaMinutes: number | null; updatedAt: string;
};
export type Customer = { email: string; name: string; mobile: string };
export type Place = { lat?: number; lng?: number; street?: string; subdivision?: string; barangay?: string; barangayOther?: string; landmark?: string };

const K = { token: 'fs-app-token', customer: 'fs-app-customer', place: 'fs-app-place', saved: 'fs-app-bookings' };
const read = <T,>(k: string, fb: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } };
const write = (k: string, v: unknown) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };

export const session = {
  get token(): string | null { return read<string | null>(K.token, null); },
  get customer(): Customer | null { return read<Customer | null>(K.customer, null); },
  set(token: string, customer: Customer) { write(K.token, token); write(K.customer, customer); },
  setCustomer(c: Customer) { write(K.customer, c); },
  clear() { write(K.token, null); write(K.customer, null); },
};
export const place = {
  get(): Place { return read<Place>(K.place, {}); },
  set(p: Place) { write(K.place, { ...place.get(), ...p }); },
};
// Bookings made on this phone without signing in, so Activity can still show them.
export const saved = {
  all(): { ref: string; token: string }[] { return read(K.saved, []); },
  add(ref: string, token: string) { write(K.saved, [{ ref, token }, ...saved.all().filter((b) => b.ref !== ref)].slice(0, 30)); },
};

export class ApiError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s; } }
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const t = session.token;
  if (t && opts.auth !== false) headers.Authorization = `Bearer ${t}`;
  let res: Response;
  try {
    res = await fetch(path, { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, cache: 'no-store' });
  } catch {
    throw new ApiError('You seem to be offline. Check your connection and try again.', 0);
  }
  const out = await res.json().catch(() => ({}));
  if (res.status === 401 && t) session.clear();
  if (!res.ok) throw new ApiError(out.error || 'Something went wrong. Please try again or message us.', res.status);
  return out as T;
}

export const peso = (n: number) => '₱' + Math.round(n || 0).toLocaleString('en-PH');
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const fmtDate = (d?: string | null, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-PH', { ...opts, timeZone: 'UTC' }) : 'Date to be agreed';
export const fmtTime = (t?: string | null) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; };
export const fmtClock = (iso?: string | null) => iso ? new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' }) : '';
export const manilaToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

// FreshStart line only. Customers never get crew numbers.
const digits = (v: string) => v.replace(/[^\d+]/g, '');
export const contact = {
  phone: biz.phone, phoneDisplay: biz.phoneDisplay,
  viber: `viber://chat?number=${encodeURIComponent(digits(biz.viber))}`,
  messenger: biz.messengerUrl,
  email: biz.email,
};

export const STAGES = [
  ['scheduled', 'Scheduled'], ['on_the_way', 'On the way'], ['arrived', 'Arrived'], ['in_progress', 'Cleaning'], ['done', 'Done'],
] as const;
export const ACTIVE_STAGES = ['on_the_way', 'arrived', 'in_progress'];

export function toast(msg: string) {
  let el = document.getElementById('app-toast');
  if (!el) { el = document.createElement('div'); el.id = 'app-toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = msg; el.classList.add('on');
  clearTimeout((el as any)._t); (el as any)._t = setTimeout(() => el!.classList.remove('on'), 3200);
}

export const avatar = (c: CrewPublic, size = 40) => c.photo
  ? `<img class="av" src="${esc(c.photo)}" alt="" width="${size}" height="${size}">`
  : `<span class="av" style="width:${size}px;height:${size}px" aria-hidden="true">${esc((c.firstName || '?')[0])}</span>`;
export const crewNames = (crew: CrewPublic[]) => crew.map((c) => `${c.firstName}${c.initial ? ' ' + c.initial + '.' : ''}`).join(', ');

export const trackUrl = (ref: string, token: string) => `/app/track/?ref=${encodeURIComponent(ref)}&t=${encodeURIComponent(token)}`;
export const payUrl = (ref: string, token: string) => `/booking/?ref=${encodeURIComponent(ref)}&t=${encodeURIComponent(token)}`;
