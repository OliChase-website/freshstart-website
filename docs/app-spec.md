# FreshStart app: live booking and crew tracking (spec v1)

Grab-style experience on the existing stack (Astro static pages + the Cloudflare Worker in
`worker/` + D1 database `DB`). No new paid services.

| Part | URL | Who | Files |
|---|---|---|---|
| Customer app | `/app/` | Customers. Installable (own manifest, scope `/app/`). | `src/pages/app/**`, `src/layouts/AppShell.astro`, `src/app/**` (client scripts/styles), `public/app/**` |
| Crew app | `/crew/` | Cleaners. Installable (own manifest, scope `/crew/`). | `src/pages/crew/**`, `src/layouts/CrewShell.astro`, `src/crew/**`, `public/crew/**` |
| Backend | `/api/app/*`, `/api/crew/*`, `/admin/crew`, `/admin/dispatch`, assign/visit forms on `/admin/booking/:ref` | Worker | `worker/app.js` (new), small hooks in `worker/index.js` |
| Website | everything else | Public | `src/layouts/Base.astro`, `public/sw.js`, `public/manifest.webmanifest` (main agent only) |

The website itself is no longer installable. Only `/app/` and `/crew/` are.

## Core idea: visits

Every trip a crew makes is a **visit**. A one-time booking has one visit (its job date/time).
A monthly plan booking has many visits, added by the admin. Crew are assigned per visit.
Tracking, ETA and stages are per visit.

Stages (in order): `scheduled` → `on_the_way` → `arrived` → `in_progress` → `done`.
Also `cancelled`. Crew press one button per step; a step can't be skipped backwards.

Stage labels for customers:
- scheduled: "Scheduled"
- on_the_way: "Crew on the way"
- arrived: "Crew has arrived"
- in_progress: "Cleaning in progress"
- done: "Done"
- cancelled: "Cancelled"

## Privacy rules (Data Privacy Act; must hold everywhere)

- The crew app sends GPS only while that crew member has a visit in `on_the_way`. The server
  refuses (`{ ok:false, tracking:false }`) location posts at any other time, and the crew app
  stops `watchPosition` when it gets `tracking:false` or the stage leaves `on_the_way`.
- Customers see the crew's position only for their own visit and only during `on_the_way`.
  At `arrived` and later the map shows the home pin only.
- Location trail rows older than 7 days are deleted (prune opportunistically on writes).
- Customers never see crew mobile numbers. Their "Call" and "Viber" buttons go to the
  FreshStart line (business.json phone/viber). Crew see the customer's name, mobile and the
  on-site contact (they already message customers the day before).
- Crew app shows a clear notice before the first trip: "Your location is shared with the
  customer and FreshStart only while you are on the way to a job."

## Data (D1, created with CREATE TABLE IF NOT EXISTS on first use, like `bookings`)

```
customers(email TEXT PRIMARY KEY, name TEXT, mobile TEXT, created_at TEXT, last_login_at TEXT)
login_codes(email TEXT PRIMARY KEY, code_hash TEXT, expires_at TEXT, attempts INTEGER, sent_count INTEGER, window_start TEXT)
sessions(token_hash TEXT PRIMARY KEY, kind TEXT, subject TEXT, created_at TEXT, expires_at TEXT)   -- kind 'customer' (subject=email) | 'crew' (subject=crew id)
crew(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, mobile TEXT UNIQUE, pin_hash TEXT, active INTEGER DEFAULT 1, photo_url TEXT, failed_logins INTEGER DEFAULT 0, locked_until TEXT, created_at TEXT)
visits(id INTEGER PRIMARY KEY AUTOINCREMENT, booking_ref TEXT, visit_date TEXT, visit_time TEXT, stage TEXT DEFAULT 'scheduled',
       on_the_way_at TEXT, arrived_at TEXT, started_at TEXT, done_at TEXT, tracking_crew_id INTEGER, note TEXT, created_at TEXT, updated_at TEXT)
visit_crew(visit_id INTEGER, crew_id INTEGER, PRIMARY KEY(visit_id, crew_id))
crew_location(crew_id INTEGER PRIMARY KEY, visit_id INTEGER, lat REAL, lng REAL, accuracy REAL, heading REAL, speed REAL, at TEXT)
location_trail(id INTEGER PRIMARY KEY AUTOINCREMENT, visit_id INTEGER, crew_id INTEGER, lat REAL, lng REAL, at TEXT)
```

Destination (the customer's home pin) is stored in the booking's `details` JSON as `lat`, `lng`
(numbers). Valid only inside the Philippines box lat 4–21, lng 116–127. Set by: the customer when
booking in the app (map pin), the customer later on the app booking screen, the crew on
arrival if still missing, or the admin.

One-time bookings: when a booking becomes `confirmed` or `completed` (or when the admin
opens it, whichever first) and it has a job_date and no visit yet, a visit is created
automatically from job_date/job_time. Monthly bookings: admin adds visits.

Tokens: random 32 hex chars, stored as SHA-256 hex. PINs: PBKDF2-SHA256, 100k iterations,
random 16-byte salt, stored `pbkdf2$iter$saltHex$hashHex`. Constant-time compare.
Sessions: customer 90 days, crew 30 days. Header `Authorization: Bearer <token>`.

ETA: haversine distance crew → destination × 1.35 road factor ÷ 18 km/h (QC traffic), rounded
up to whole minutes, minimum 1. `null` if either point is missing. Always shown as "about N min".

## Customer API (`/api/app/*`, JSON, `cache-control: no-store`)

Errors: `{ error: "Plain sentence for the customer." }` with 4xx.

`POST /api/app/login` `{ email }` → `{ ok:true }`. Emails a 6-digit code via Resend
(subject "Your FreshStart sign-in code: 123456"), valid 10 minutes. Max 5 codes per email per
hour, max 5 wrong tries per code. Always answers ok for a well-formed email (don't reveal
whether it has bookings).

`POST /api/app/verify` `{ email, code }` → `{ token, customer: { email, name, mobile } }`.
Creates the customer row if needed (name/mobile filled from their latest booking if any).

`POST /api/app/logout` (auth) → `{ ok:true }`.

`GET /api/app/me` (auth) → `{ customer, bookings: [BookingSummary] }`, every booking whose
email matches (case-insensitive), newest job first.
`BookingSummary = { ref, token, status, statusLabel, service, date, time, total, balance, monthly, next: VisitSummary|null, live: boolean }`
(`token` is the booking's existing token so the app can call the booking endpoints below
and open `/booking/?ref&t` for payment).

`PATCH /api/app/me` (auth) `{ name?, mobile? }` → `{ customer }`.

`GET /api/app/bookings/:ref?t=TOKEN` (no login needed when `t` matches; or auth whose email
matches) → `{ booking: <existing publicView>, destination: {lat,lng}|null, visits: [VisitSummary], live: Live|null }`
`VisitSummary = { id, date, time, stage, stageLabel, crew: [CrewPublic] }`
`CrewPublic = { firstName, initial, photo }` (e.g. "Maria", "M", null)

`GET /api/app/bookings/:ref/live?t=TOKEN` → `Live|null`. Poll every 5 s while stage is
`on_the_way`, every 20 s otherwise, stop when `done`/`cancelled` or no visit today.
```
Live = {
  visitId, date, time, stage, stageLabel,
  timeline: [{ stage, label, at|null }],          // scheduled..done, at = ISO time reached
  crew: [CrewPublic],
  crewLocation: { lat, lng, accuracy, heading, at } | null,   // only during on_the_way
  destination: { lat, lng } | null,
  etaMinutes: number | null,                      // only during on_the_way
  updatedAt
}
```
"Live" picks the visit to show: one in on_the_way/arrived/in_progress; else today's
scheduled visit; else the next scheduled visit; else the latest done visit (shown as done).

`POST /api/app/bookings/:ref/location` `{ t?, lat, lng }` (token or auth) → `{ destination }`.
Allowed until the visit is `in_progress`.

Booking from the app uses the existing `POST /api/bookings` with two new optional
fields `lat`, `lng` (validated to the Philippines box, saved in details) and `source: "app"`.
The existing response `{ ref, token, status, link }` is unchanged. Payment stays on
`/booking/?ref=&t=` (the app opens it inside the app, it's same-origin).

## Crew API (`/api/crew/*`)

`POST /api/crew/login` `{ mobile, pin }` → `{ token, crew: { id, name } }`. Mobile normalised
to 09XXXXXXXXX. 5 wrong PINs lock the account 15 minutes. Inactive crew can't log in.

`POST /api/crew/logout` (auth).

`GET /api/crew/jobs` (auth) → `{ crew:{id,name}, jobs: [CrewJob] }` — visits assigned to me
from yesterday to 14 days ahead plus any not-done visit in on_the_way/arrived/in_progress,
sorted by date/time.
```
CrewJob = {
  visitId, ref, date, time, stage, stageLabel, service,
  customerName, customerMobile, onsiteName, onsiteMobile,
  address, landmark, barangay, destination: {lat,lng}|null,
  access, parking, pets, someoneHome, utilities, buildingRules, focus, avoid, instructions,
  team: [{ id, name }],                // everyone on the visit
  trackingByMe: boolean,
  balanceDue: number                   // peso to collect on the day (0 if paid in full)
}
```

`POST /api/crew/jobs/:visitId/stage` `{ stage }` (auth, must be assigned) → `{ job: CrewJob }`.
Only the next stage is allowed (or `on_the_way` → `arrived` etc.). Effects:
- `on_the_way`: sets tracking_crew_id = me; emails the customer "Your FreshStart crew is on
  the way" with a "Track live" button to `/app/track/?ref=REF&t=TOKEN`; alerts admin (email, no SMS).
- `arrived`: stops tracking (clears crew_location.visit_id for me).
- `done`: alerts admin "Job done" (email + SMS if configured) so they can collect the balance.
Customer emails other than on_the_way: none (avoid noise).

`POST /api/crew/location` `{ lat, lng, accuracy?, heading?, speed? }` (auth) →
`{ ok:true, tracking:true, visitId }` if I am tracking an on_the_way visit, else
`{ ok:false, tracking:false }`. Ignores posts less than 4 s after my previous one
(returns ok:true, tracking:true, skipped:true). Upserts crew_location, appends location_trail.

`POST /api/crew/jobs/:visitId/destination` `{ lat, lng }` (auth, assigned) → `{ job }`. Saves
the customer pin into the booking (use when the pin is missing or wrong; crew tap
"Save this spot as the customer's address" on arrival).

## Admin (HTML, Basic auth like today)

- `/admin/crew`: list crew (name, mobile, active, last location time), form to add (name,
  mobile, PIN 4–6 digits), reset PIN, deactivate/activate. Link "Crew app: /crew/".
- `/admin/booking/:ref`: new "Visits and crew" card: list visits (date, time, stage, crew),
  form "Add visit" (date, time, crew checkboxes), per visit "Change crew", "Cancel visit".
  Destination: show "Customer location: set / not set", lat/lng inputs with a "Pick on map"
  Leaflet map (click to place). Link to track page for that booking.
- `/admin/dispatch`: today's visits (Manila date) in a list + a Leaflet map with every crew
  member's last location (green if tracking, grey + "last seen" otherwise) and each job's
  destination pin. Refreshes every 10 s from `GET /admin/api/live` (JSON, same auth).
- Header links: All bookings · Dispatch · Crew.
- Admin pages load Leaflet from `https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css`
  and `.../leaflet.js` (the Worker can't use the Astro bundle).

## Maps

Leaflet 1.9 with OpenStreetMap tiles `https://tile.openstreetmap.org/{z}/{x}/{y}.png`,
attribution `&copy; OpenStreetMap contributors` (required). Pages built by Astro import
`leaflet` from npm (already in package.json) and `leaflet/dist/leaflet.css`. Default centre
when nothing is known: Fairview, QC `[14.7106, 121.0614]`, zoom 14. Crew marker: teal circle
with the crew initial and a heading arrow when available; home marker: apricot pin.
Animate the crew marker between updates (simple 1 s linear interpolation).

## Look and feel

Brand tokens from `src/styles/global.css`: lagoon `#0E4F4A`, lagoon-deep `#0A3834`,
lagoon-soft `#E3F1EC`, mint `#BFEADB`, apricot `#FF9A5C` (main buttons, ink text on it),
apricot-ink `#9C3F14`, tile `#F3F6F4`, ink `#16302D`, ink-muted `#4A5F5C`, line `#D6E2DD`.
Fonts: Bricolage Grotesque (display) + Figtree (text), from Google Fonts as in Base.astro.
Icons: inline SVG, 24px, 2px stroke, round caps (same style as the website tab bar).
Mobile first; the app should feel native: full-height layout, bottom tab bar, bottom sheets
over a full-screen map, 48px touch targets, safe-area insets, no page zoom on inputs (16px+).
American English, short and friendly. No claims we can't back up (no insurance, no "#1").
Don't advertise mattress or carpet cleaning. Never call the payment email an invoice.

## PWA

Each app has its own `manifest.webmanifest` (in `public/app/`, `public/crew/`), id/scope/start_url
under its path, icons reuse `/icons/*` (crew may reuse them too), and its own service worker at
`/app/sw.js` / `/crew/sw.js` with scope limited to its folder. Service workers never cache
`/api/*`, and use network-first for pages. Map tiles are not cached by the SW.
`<meta name="robots" content="noindex">` on every app and crew page; they are excluded from the
sitemap (main agent handles astro.config).

## Testing locally

`npm run build && npx wrangler dev --local` serves everything with a local D1. Put test
secrets in `.dev.vars` (git-ignored): `ADMIN_PASSWORD=test`. Without RESEND_API_KEY emails
are logged, not sent; in that mode `/api/app/login` also logs the code with
`console.log('DEV login code', email, code)` so it can be tested (only when RESEND_API_KEY is unset).
