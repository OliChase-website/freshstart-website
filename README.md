# FreshStart Cleaning Co. website

Astro static site. Every push to `main` is deployed by Cloudflare Workers (static assets).

## Run it locally

```bash
npm install
npm run dev      # http://localhost:4321
npm run build    # checks every page's SEO fields, then builds to dist/
```

## Where to edit things

| What | File |
|---|---|
| Business name, phone, Viber, Messenger link, socials, hours, service areas, GA4 ID, booking form link | `src/data/business.json` (a contact button stays hidden until its placeholder is replaced) |
| Site URL (domain) | `astro.config.mjs` (`SITE_URL`) and `public/robots.txt` |
| A service page: title tag, meta description, H1, hero line, price, booking link, FAQs, related pages | Frontmatter at the top of `src/content/services/<page>.md` (file name = page URL, e.g. `deep-cleaning-quezon-city.md` is /deep-cleaning-quezon-city/) |
| A service page's body copy and price tables | The Markdown below the frontmatter in the same file |
| Publish or hide a service | `draft: true` hides it (mattress and carpet cleaning are hidden until the equipment arrives) |
| Area pages (/areas/fairview/ etc.) | `src/content/areas/*.md` (`draft: true` until there are 2+ real jobs there; add them under `jobs:`) |
| Images | Drop files into `src/assets/images/` named as in `src/data/images.json` (see below) |
| Blog guides | `src/content/blog/*.md` (`draft: true` until ready) |
| Social media posts (planning and automation; not published on the site) | `src/content/social/*.md` |
| Colors and fonts | `src/styles/global.css` |
| Home, weekly cleaning plans (membership), prices, book, about pages | `src/pages/*.astro` (plans page: `src/pages/weekly-cleaning-plans.astro`, plan data in `src/data/membership.json`) |
| Closed dates (holidays): blocks the booking forms and API | `closedDates` in `src/data/business.json`; keep Google's holiday hours in step |
| Old URLs (301 redirects) | `public/_redirects` |

The build fails on purpose if a service or area page title is over 60 characters or a meta description is over 155 (guides: 70 and 165), so a bad SEO edit never goes live.

## Prices and the calculator

All home prices come from `src/lib/pricing.js` (rates for one-time cleans) and `src/data/membership.json` (`rate` of each Home plan). The price calculator (`src/components/PriceCalc.astro`: home, prices, plans and home cleaning pages, and `/app/prices/`), both booking forms and the booking API all use `quote()` from that file, so change a price there and it changes everywhere. The example tables in `src/content/services/*.md` are typed by hand: update them too.

Junk removal loads and prices are in `JUNK` in the same file (the small load is 5 bulky items or 15 sacks; the half and full truck limits follow the Price Book crew hours). The customer app lists its services from `src/app/services.ts`; the build fails if a service in `pricing.js` is missing there.

## Service page frontmatter

```yaml
url: "deep-cleaning-quezon-city"          # page address, no slashes (flat, keyword-led)
level: "primary"
title: "Deep Cleaning Service in Quezon City | FreshStart"   # 60 characters max
description: "Meta description, 155 characters max."
h1: "Deep cleaning service in Quezon City"
hero: "One-line promise under the H1."
priceFrom: "From ₱3,290"
gbp: "Deep cleaning (House cleaning service)"   # the GBP item this page mirrors
serviceType: "Deep cleaning"                     # schema.org Service type
offerPrice: 3290                                 # lowest price, for structured data
book: "deep"                                     # src/lib/pricing.js SERVICES id: the Book online button opens /book/?service=deep
planBox: true                                    # home cleaning pages: show the "Save with a plan" box
gallery: []                                      # extra image slots from images.json shown after the copy
draft: false
faqs: [{"q": "Question?", "a": "Answer."}]
related: ["move-out-cleaning-quezon-city"]
```

Each page automatically gets: canonical URL, Open Graph tags, LocalBusiness + Service + BreadcrumbList (+ FAQPage) JSON-LD, sitemap entry, breadcrumbs, related links, the "How to book" steps and the Book online button (with a small "Questions? Message us" link).

## Pages and URLs

| Page | URL |
|---|---|
| Weekly cleaning plans (Home, Business, Industrial, Custom memberships) | /weekly-cleaning-plans/ |
| House cleaning | /house-cleaning-quezon-city/ |
| Deep cleaning | /deep-cleaning-quezon-city/ |
| Move-in / move-out cleaning | /move-out-cleaning-quezon-city/ |
| Post-renovation cleaning | /post-renovation-cleaning-quezon-city/ |
| After-party cleaning | /after-party-cleaning-quezon-city/ |
| Airbnb cleaning | /airbnb-cleaning-quezon-city/ |
| Rental turnover cleaning | /rental-turnover-cleaning-quezon-city/ |
| Office, clinic and shop cleaning | /office-cleaning-quezon-city/ |
| Sofa cleaning | /sofa-cleaning-quezon-city/ |
| Pressure washing | /pressure-washing-quezon-city/ |
| Car wash at home (basic wash, vacuum, wipe-down) | /car-wash-at-home-quezon-city/ |
| Property Care (vacant house care) | /property-care-quezon-city/ |
| Grass cutting and vacant lot care | /grass-cutting-quezon-city/ |
| Junk removal and garbage collection | /junk-removal-quezon-city/ |
| Mattress cleaning, carpet cleaning (drafts, hidden) | /mattress-cleaning-quezon-city/, /carpet-cleaning-quezon-city/ |

Every old URL (/house-cleaning/deep-cleaning/, /membership/ and so on) 301-redirects to its new page via `public/_redirects`.

## Images

`src/data/images.json` lists every image slot: the file name to use, the page, the aspect ratio, the alt text and a description of the scene. Save an image in `src/assets/images/` with that file name (any of .jpg, .png, .webp, .avif) and push: the build resizes it, converts it to AVIF and WebP, lazy-loads everything except the hero, and uses it for that page's link preview and schema. A slot with no file shows nothing. `public/og-default.png` is the fallback link-preview image.

AI-made pictures are labelled "Illustration" on the page. Set `"real": true` on a slot once it holds a real FreshStart photo.

Area pages and before-and-after photos must be real FreshStart job photos (no client faces, house numbers or plate numbers).

## SEO and tracking

- LocalBusiness schema on the home page; Service (with Offer or OfferCatalog), BreadcrumbList and FAQPage on every service page; Article on guides.
- Every service page shows the six areas (linked to each area page once it is live) and links to the prices page.
- Google Analytics 4: put the measurement ID in `ga4Id` in `business.json`. Clicks on Messenger, Viber, call, email and booking buttons are sent as events `click_messenger`, `click_viber`, `click_call`, `click_email`, `click_book`, `click_quote`, `click_booking_form`.
- Search Console: verify the domain with a DNS TXT record in Cloudflare (preferred), or paste the HTML-tag code into `searchConsoleVerification`. Submit `https://freshstartcleaningqc.com/sitemap-index.xml`.

## Prices

The FreshStart Price Book is the source of truth. When a price changes, update the service page(s), the Google Business Profile service, the Facebook price card and the workbook on the same day, and change `pricesUpdated` in `business.json`.

## Online booking and payment

Customers book at /book/: they answer the questionnaire, see the price as they go (src/lib/pricing.js, the same calculator the server uses), and get a booking number (FS-2026-0001) plus GCash and bank details. Jobs under ₱3,000 pay in full, ₱3,000 and up pay a 50% down payment, monthly plans pay the first month, or 3, 6 or 12 months up front. They enter their GCash or bank reference on /booking/, you check it in the GCash or bank app and click **Mark as paid** at /admin, and the customer is emailed the confirmation and payment acknowledgment.

- Code: worker/index.js (API, emails, alerts, admin), src/pages/book.astro (form), src/pages/booking.astro (customer booking page).
- Prices: change them in src/lib/pricing.js (and membership.json for memberships). Keep the service pages and the price book in step.
- Bookings are stored in the Cloudflare D1 database freshstart-bookings (binding DB). The table is created automatically.
- Admin: https://freshstartcleaningqc.com/admin (username admin, password = ADMIN_PASSWORD secret).
- Secrets (Cloudflare → Workers & Pages → freshstart-website → Settings → Variables and Secrets, type Secret): ADMIN_PASSWORD, RESEND_API_KEY, GCASH_NAME, GCASH_NUMBER, BANK_NAME, BANK_ACCOUNT_NAME, BANK_ACCOUNT_NUMBER, optional SEMAPHORE_API_KEY (SMS alerts). Never put these in the repository: it is public.
- Plain settings in wrangler.jsonc vars: FROM_EMAIL, ALERT_EMAIL, ALERT_MOBILE, SITE_URL.
- Emails are sent with Resend from info@freshstartcleaningqc.com (domain verified in Resend; DNS records in Cloudflare).
- One-time cleaning and plans are booked separately: /book/ asks which one first, the app's /app/book/ lists one-time services only, and plans start from /app/book/?service=membership_home. One-time bookings are never shown a plan offer. When a one-time home job's balance is marked paid, the customer gets a thank-you email; for jobs paid in full up front, it is sent when you click **Mark job done**.
- Marking a payment as paid in /admin always sets the booking to Confirmed and emails the customer their confirmation and payment acknowledgment, even when it is paid in full. /admin shows whether the email was sent, with a button to send it again. Completed is set by **Mark job done** or **Mark balance paid**.
- 3-month plans are paid in full before the first visit (3 × the monthly price) and include the free deep clean on Tidy and Fresh. Home Spotless has no monthly option for its first 3 months. Logic: `planTerm` in src/lib/pricing.js.
- The email is a payment acknowledgment, not a BIR invoice, until BIR-registered invoicing is set up.
- Google Sheet log: every booking change is sent to the FreshStart Bookings Log sheet (tabs Bookings and Transaction log) through the Apps Script web app in sheets/apps-script.gs. Secrets: SHEET_WEBHOOK_URL, SHEET_TOKEN. /admin has a button to resend every booking.
- Phone: mail received at info@ (Resend inbox) is forwarded to FORWARD_TO by the Resend webhook at /api/inbound (secret RESEND_WEBHOOK_SECRET; RESEND_API_KEY must have Full access). /admin works on a phone; add it to the home screen.
- Local test: put test values in .dev.vars (git-ignored), run `npm run build` then `npx wrangler dev --local`.

## Deploy (Cloudflare Workers, free)

The Cloudflare Worker `freshstart-website` is connected to this repository and rebuilds the site on every push to `main`, usually live within a minute or two. A build that fails (for example an SEO field over its length limit) is not published, so the live site never breaks.

Cloudflare build settings (Worker → Settings → Build):

| Setting | Value |
|---|---|
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |
| Build variable | `NODE_VERSION` = `22` |

`wrangler.jsonc` tells Cloudflare to serve `dist/` as static files, with trailing-slash URLs and `404.html` for missing pages. `public/_headers` sets long caching for Astro's fingerprinted files.

Custom domains: `freshstartcleaningqc.com` (main) and `www.freshstartcleaningqc.com`, with a Cloudflare redirect rule sending www to the bare domain. The domain's DNS is on Cloudflare, so the Google Workspace records (MX, SPF, DKIM, DMARC) live there too.

`.github/workflows/build-check.yml` runs the same build on GitHub so problems show as a red X on the commit.

## App, crew app and dispatch (live tracking)

Spec: `docs/app-spec.md`. Backend: `worker/app.js` (routes from `worker/index.js`).

- **Customer app** `/app/`: customers sign in with a 6-digit code emailed to them (no password), see their bookings and watch their crew on a map with an ETA while the crew is on the way. Tracking links in emails work without signing in (`/app/track/?ref=&t=`).
- **Crew app** `/crew/`: cleaners sign in with their mobile number and PIN, see their jobs and tap **On the way → Arrived → Start cleaning → Done**. Their phone shares GPS only while a job is "On the way"; the server refuses location at any other time. Location history is deleted after 7 days.
- **Admin**: `/admin/crew` (add cleaners, set or reset PINs, deactivate), `/admin/dispatch` (today's jobs and every crew member on a live map), and a **Visits and crew** card on each booking (assign crew, add plan visits, set the customer's map pin). One-time bookings get their visit automatically when confirmed; monthly plans need each visit added.
- Customers see crew first names only, never their numbers. Emails: the customer gets "Your crew is on the way" with a Track live button; you get alerts for on the way (email) and job done (email and SMS).
- Data lives in the same D1 database (tables `crew`, `visits`, `visit_crew`, `crew_location`, `location_trail`, `customers`, `sessions`, `login_codes`, created automatically). Maps use OpenStreetMap tiles (free, attribution required).
