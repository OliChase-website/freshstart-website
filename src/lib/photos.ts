// "Photos of your place" picker, shared by /book/, /app/book/ and /booking/.
// Photos are shrunk to JPEG on the phone before sending. Redrawing them also drops the hidden GPS
// location that phones save inside picture files.
export const MAX_PHOTOS = 8;
const MAX_SIDE = 1600;
const TARGET = 900_000; // bytes; the API accepts up to 1.2 MB

async function load(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* older browsers: use an <img> */ }
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 10_000); }
}
export async function shrink(file: File): Promise<Blob> {
  const img = await load(file);
  const w0 = 'naturalWidth' in img ? img.naturalWidth : img.width, h0 = 'naturalHeight' in img ? img.naturalHeight : img.height;
  if (!w0 || !h0) throw new Error('unreadable');
  for (const [side, quality] of [[MAX_SIDE, 0.82], [MAX_SIDE, 0.65], [1200, 0.65], [900, 0.6]] as const) {
    const k = Math.min(1, side / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', quality));
    if (blob && blob.size <= TARGET) return blob;
  }
  throw new Error('too large');
}

const api = (ref: string, path = '') => `/api/bookings/${encodeURIComponent(ref)}/photos${path}`;
async function call(url: string, method: string, t: string, body?: Blob): Promise<string[]> {
  const res = await fetch(url, { method, headers: { 'X-Booking-Token': t, ...(body ? { 'Content-Type': 'image/jpeg' } : {}) }, body });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'The photo did not upload. Please try again.');
  return out.photos || [];
}
export const sendPhoto = (ref: string, t: string, blob: Blob) => call(api(ref), 'POST', t, blob);
export const removePhoto = (ref: string, t: string, url: string) => call(api(ref, `/${url.split('/').pop()}`), 'DELETE', t);
export const photosDone = (ref: string, t: string) => call(api(ref, '/done'), 'POST', t).catch(() => []);

/** The picker in a booking form: keeps shrunk photos until the booking exists, then upload() sends them. */
export function mountPicker(root: HTMLElement) {
  const input = root.querySelector<HTMLInputElement>('input[type=file]')!;
  const list = root.querySelector<HTMLElement>('[data-ph-list]')!;
  const add = root.querySelector<HTMLElement>('[data-ph-add]')!;
  const msg = root.querySelector<HTMLElement>('[data-ph-msg]')!;
  let items: { blob: Blob; url: string }[] = [];
  let busy: Promise<void> = Promise.resolve();
  const say = (t: string) => { msg.textContent = t; msg.hidden = !t; };
  const draw = () => {
    list.replaceChildren(...items.map((it, i) => thumb(it.url, i, () => { URL.revokeObjectURL(it.url); items = items.filter((x) => x !== it); say(''); draw(); })));
    add.hidden = items.length >= MAX_PHOTOS;
  };
  input.addEventListener('change', () => {
    const files = [...(input.files || [])]; input.value = '';
    busy = busy.then(async () => {
      let bad = 0, over = 0;
      say('Adding your photos…');
      for (const f of files) {
        if (items.length >= MAX_PHOTOS) { over++; continue; }
        try { const blob = await shrink(f); items.push({ blob, url: URL.createObjectURL(blob) }); draw(); } catch { bad++; }
      }
      say(bad ? `We couldn't read ${bad === 1 ? 'one photo' : `${bad} photos`}. Try a JPG, or send it to us on Messenger.` : over ? `You can add up to ${MAX_PHOTOS} photos.` : '');
    });
  });
  return {
    /** Sends every photo. Returns how many failed; a failed photo never blocks the booking. */
    async upload(ref: string, t: string, onStep: (n: number, total: number) => void) {
      await busy;
      let failed = 0;
      for (const [i, it] of items.entries()) {
        onStep(i + 1, items.length);
        try { await sendPhoto(ref, t, it.blob); } catch { try { await sendPhoto(ref, t, it.blob); } catch { failed++; } }
      }
      if (items.length > failed) await photosDone(ref, t);
      return failed;
    },
  };
}

export function thumb(url: string, i: number, onRemove?: () => void) {
  const el = document.createElement('div'); el.className = 'ph-item';
  const img = document.createElement('img'); img.src = url; img.alt = `Photo ${i + 1}`; el.append(img);
  if (onRemove) {
    const x = document.createElement('button'); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', `Remove photo ${i + 1}`);
    x.addEventListener('click', onRemove); el.append(x);
  }
  return el;
}
