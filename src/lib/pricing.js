// FreshStart online booking: one price calculator shared by the booking form (browser)
// and the booking API (Cloudflare Worker), so the price a customer sees is the price
// the server charges. Source: FreshStart Price Book v3 (Dec 2026) and membership.json.
// Change a price here and both the form and the server use it.
import raw from '../data/membership.json';

export const AREAS = ['Fairview', 'North Fairview', 'Greater Lagro', 'Kaligayahan', 'Pasong Putik', 'Novaliches'];
export const OTHER_QC = 'Elsewhere in Quezon City';
export const NORTH_CALOOCAN = 'North Caloocan';
// Places we serve with a transport charge. The customer also types the barangay.
export const OUTSIDE_AREAS = [NORTH_CALOOCAN, OTHER_QC];
export const isOutside = (area) => OUTSIDE_AREAS.includes(area);
// City for a stored area, e.g. 'Deparo (North Caloocan)' is in Caloocan.
export const cityOf = (area) => (String(area || '').includes(NORTH_CALOOCAN) ? 'Caloocan' : 'Quezon City');
export const TRANSPORT_OUTSIDE = 250;
// One-time jobs: 30% deposit, rounded to the nearest ₱100 (at least ₱200). The balance is paid after the customer checks the work.
export const DEPOSIT_RATE = 0.3;
export const depositFor = (total) => Math.min(total, Math.max(200, Math.round((total * DEPOSIT_RATE) / 100) * 100));
// Weekends cost the same as weekdays (since 28 Dec 2026).

// First-clean offer: a deep clean at a special price for the first 10 new customers (approved 28 Dec 2026).
// Set active to false once 10 have booked. Each extra bathroom is added at the normal rate.
export const FIRST_CLEAN = {
  active: true,
  label: 'First-clean offer (first 10 new customers)',
  tiers: [{ maxSqm: 30, name: 'Studio', price: 2690 }, { maxSqm: 45, name: '1 bedroom', price: 3190 }],
};

// Round down to the nearest ₱x90 (Price Book quoting rule).
export function r90(x) {
  x = Math.floor(x);
  if (x < 90) return x;
  return x - ((((x - 90) % 100) + 100) % 100);
}
// Round to the nearest ₱x90 (per-sqm home prices, Dec 2026).
export const near90 = (x) => Math.floor((x + 60) / 100) * 100 - 10;
export const peso = (n) => (n < 0 ? '−' : '') + '₱' + Math.abs(Math.round(n)).toLocaleString('en-PH');

export const HOME_ADDONS = [
  { id: 'fridge', label: 'Inside fridge', price: 390 },
  { id: 'oven', label: 'Inside oven', price: 490 },
  { id: 'windows', label: 'Inside windows (per room)', price: 290, perUnit: true, max: 10 },
  { id: 'laundry', label: 'Laundry folding (per load)', price: 290, perUnit: true, max: 5 },
  { id: 'extraHour', label: 'Extra cleaner-hour', price: 450, perUnit: true, max: 8 },
];
export const CAR = {
  sedan: { label: 'Sedan', wash: 450, plan: 1490 },
  suv: { label: 'SUV / MPV', wash: 550, plan: 1790 },
  van: { label: 'Pickup / van', wash: 650, plan: 2090 },
};
export const CAR_CALLOUT = 300;
export const AIRBNB = { studio: ['Studio', 990], '1br': ['1 bedroom', 1290], '2br': ['2 bedrooms', 1690], '3br': ['3 bedrooms or house', 2190] };
export const VHC = { basic: ['Basic, 2 visits a month', 1990], weekly: ['Weekly, 4 visits a month', 3790], plus: ['Plus: weekly visits + 1 standard clean (up to 80 sqm) + yard sweep', 5990] };

// Junk removal loads (Price Book section 3.8). The small load is 5 bulky items or 15 sacks. The Price Book gives no item
// count for the half and full truck, so theirs follow its crew hours: 2x and 4x the small load.
// The full truck is quoted per job (quote: true). To sell it online, replace that with a price.
// Dumping fees are never in the price: they are charged at cost.
export const JUNK = {
  loads: [
    { id: 'small', label: 'Small load', bulky: 5, sacks: 15, price: 3490 },
    { id: 'half', label: 'Half truck', bulky: 10, sacks: 30, price: 6390 },
    { id: 'full', label: 'Full truck', bulky: 20, sacks: 60, quote: true },
  ],
  feeNote: 'Dumping fee not included. If the disposal site charges one, we add it at cost and tell you the amount before the pickup.',
};
// The smallest load that fits, or null when it needs more than a full truck. A mix of items and sacks shares the
// space, with 10% leeway (the Price Book quotes 2 bulky items + 10 sacks as a small load).
export function junkLoad(bulky, sacks) {
  return JUNK.loads.find((l) => bulky <= l.bulky && sacks <= l.sacks && bulky / l.bulky + sacks / l.sacks <= 1.1) || null;
}
const count = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : '');
export const junkText = (d = {}) => [count(Number(d.bulky) || 0, 'bulky item', 'bulky items'), count(Number(d.sacks) || 0, 'sack or box', 'sacks or boxes'), d.heavy ? 'includes construction debris' : ''].filter(Boolean).join(', ');

// Service catalog. kind decides which questions the form asks and how the price is built.
export const SERVICES = {
  standard: { group: 'Home cleaning', label: 'Standard home clean', kind: 'sqm', base: 1150, rate: 26, bath: 300, addons: true, car: true },
  deep: { group: 'Home cleaning', label: 'Deep clean', kind: 'sqm', base: 2350, rate: 45, bath: 400, addons: true, car: true },
  moveout: { group: 'Home cleaning', label: 'Move-in / move-out clean (empty home)', kind: 'sqm', base: 2000, rate: 40, bath: 300, addons: true, car: true },
  afterparty: { group: 'Home cleaning', label: 'After-party clean-up', kind: 'sqm', rate: 45, min: 2490, car: true, note: 'Garbage bagging included; hauling it away is quoted separately.' },
  postreno: { group: 'Home cleaning', label: 'Post-renovation clean', kind: 'quote', rate: 80, min: 5990, note: 'Quoted from photos: ₱80 per sqm, minimum ₱5,990. Debris hauling is quoted separately.' },
  membership_home: { group: 'Memberships (monthly)', label: 'Home membership', kind: 'membership', plan: 'home', monthly: true },
  membership_business: { group: 'Memberships (monthly)', label: 'Business membership', kind: 'membership', plan: 'business', monthly: true },
  airbnb: { group: 'Rentals', label: 'Airbnb turnover', kind: 'airbnb' },
  room: { group: 'Rentals', label: 'Boarding house room turnover', kind: 'rooms', price: 690 },
  office_std: { group: 'Business cleaning', label: 'Office, shop or clinic: one-time standard clean', kind: 'sqm', rate: 35, min: 1990 },
  office_deep: { group: 'Business cleaning', label: 'Office, shop or clinic: one-time deep clean', kind: 'sqm', rate: 60, min: 3990 },
  office_visit: { group: 'Business cleaning', label: 'Business cleaning: single visit', kind: 'sqm', rate: 25, clinicRate: 30, min: 990 },
  driveway: { group: 'Pressure washing', label: 'Driveway, garage, carport or patio washing', kind: 'pw', setup: 1190, rate: 50, min: 1990, stains: true, outdoor: true },
  wall: { group: 'Pressure washing', label: 'Wall, fence or gate washing', kind: 'pw', setup: 1190, rate: 80, min: 0, outdoor: true },
  carwash: { group: 'Car care at home', label: 'Car wash, vacuum and wipe-down at home', kind: 'cars', outdoor: true },
  carplan: { group: 'Car care at home', label: 'Monthly car plan (4 washes)', kind: 'carplan', monthly: true, outdoor: true },
  vhc: { group: 'Property Care', label: 'Vacant House Care (monthly)', kind: 'vhc', monthly: true },
  inspection: { group: 'Property Care', label: 'Rented-unit inspection', kind: 'fixed', price: 790 },
  lotcut: { group: 'Property Care', label: 'Vacant lot grass cutting (one visit)', kind: 'lotcut', outdoor: true },
  lotclear: { group: 'Property Care', label: 'Overgrown lot: first clearing', kind: 'sqm', rate: 25, min: 2990, outdoor: true, note: 'Hauling the cut debris away is quoted per trip.' },
  lotplan: { group: 'Property Care', label: 'Lot Care Plan (monthly)', kind: 'lotplan', monthly: true, outdoor: true },
  // Sofa cleaning is off until the extraction equipment arrives. To bring it back: restore this line, set draft: false in
  // src/content/services/sofa-cleaning-quezon-city.md, add it to the menu in Base.astro and undo the 302s in public/_redirects.
  // sofa: { group: 'Sofa and upholstery', label: 'Sofa and upholstery cleaning', kind: 'quote', note: 'Quoted from photos. Send the request and we reply with a fixed price.' },
  // Off until the crew has the equipment: interior detailing (seat shampooing), wax and engine wash.
  // interior: { group: 'Car care at home', label: 'Car interior detailing', kind: 'quote', outdoor: true, note: 'Quoted from photos. Send the request and we reply with a fixed price.' },
  junk: { group: 'Junk removal', label: 'Junk removal and hauling', kind: 'junk', min: JUNK.loads[0].price },
  village: { group: 'Junk removal', label: 'Village garbage collection (for HOAs)', kind: 'quote', note: 'About ₱97 per household a month for weekly collection in a 300-home village. Tell us how many households you have and we reply with a quote after a site visit.' },
  other: { group: 'Something else', label: 'Something else / not sure', kind: 'quote' },
};

// Home prices: a base amount, a rate per sqm and an amount for each extra bathroom.
// Homes under 20 sqm are priced as 20 sqm.
export const MIN_SQM = 20;
const homeSqm = (sqm) => Math.max(MIN_SQM, Math.floor(Number(sqm)) || 0);
const extraBaths = (baths) => Math.max(0, Math.min(20, Math.floor(Number(baths)) || 1) - 1);
const rawOneTime = (s, sqm, baths) => s.base + s.rate * homeSqm(sqm) + s.bath * extraBaths(baths);
export const oneTimePrice = (id, sqm, baths = 1) => near90(rawOneTime(SERVICES[id], sqm, baths));
for (const id of ['standard', 'deep', 'moveout']) SERVICES[id].min = oneTimePrice(id, MIN_SQM);
// The first-clean offer price for a home, or null when the offer does not cover that size.
export function firstCleanPrice(sqm, baths = 1) {
  const t = FIRST_CLEAN.active && Number(sqm) > 0 && FIRST_CLEAN.tiers.find((x) => Number(sqm) <= x.maxSqm);
  return t ? t.price + SERVICES.deep.bath * extraBaths(baths) : null;
}
export function firstCleanDiscount(sqm, baths = 1) {
  const p = firstCleanPrice(sqm, baths);
  return p == null ? 0 : Math.max(0, oneTimePrice('deep', sqm, baths) - p);
}
// Monthly price of a Home plan tier (its rate is in membership.json).
export function homePlanPrice(tier, sqm, baths = 1) {
  const r = tier.rate, n = homeSqm(sqm);
  const visit = r.base + r.sqm * Math.min(n, 60) + r.over60 * Math.max(0, n - 60) + r.bath * extraBaths(baths);
  return near90(r.visits * visit + r.deep * rawOneTime(SERVICES.deep, n, baths));
}
// membership.json with the Home prices filled in for each example size. Pages import this, not the file.
export const membership = {
  ...raw,
  plans: raw.plans.filter((p) => !p.draft).map((p) => p.id !== 'home' ? p : {
    ...p, tiers: p.tiers.map((t) => ({ ...t, prices: p.bandSizes.map(([sqm, baths], i) => [homePlanPrice(t, sqm, baths), t.hours[i]]) })),
  }),
};
const bathText = (b) => { const n = extraBaths(b) + 1; return `${n} bathroom${n > 1 ? 's' : ''}`; };

// Member offer: a free one-time deep clean for Home Tidy or Fresh members who pay
// 3, 6 or 12 months up front. A 3-month plan is always paid in full before the first visit. Spotless already includes a deep clean in month 1.
export const MEMBER_OFFER = {
  label: 'Free deep clean',
  plan: 'home',
  tiers: ['Tidy', 'Fresh'],
  minMonths: 3,
  finePrint: 'Home Tidy or Fresh, when you pay 3 months or more up front. One free deep clean per home. It is your first visit.',
};
export const SPOTLESS_DEEP_NOTE = 'Deep clean included in month 1.';

// One-time Home cleaning and Rentals jobs get a thank-you email once the job is done.
export const THANKS_GROUPS = ['Home cleaning', 'Rentals'];
export function thanksApplies(serviceId) {
  const s = SERVICES[serviceId];
  return !!s && THANKS_GROUPS.includes(s.group) && !s.monthly && s.kind !== 'quote';
}
// Lowest monthly Home plan price (a 20 sqm studio on Tidy).
export const HOME_PLAN_FROM = Math.min(...membership.plans.find((p) => p.id === 'home').tiers.flatMap((t) => t.prices.map((x) => x[0])));
// What the free deep clean would normally cost for this home, as [low, high].
export function deepCleanWorth(sqm, baths = 1) {
  if (!(Number(sqm) > 0)) return null;
  const p = oneTimePrice('deep', sqm, baths);
  return [p, p];
}
export const worthText = (w) => !w ? '' : w[0] === w[1] ? `worth ${peso(w[1])}` : `worth ${peso(w[0])}–${peso(w[1])}`;
// True when the member offer applies to a membership request.
export function offerApplies(b = {}) {
  const s = SERVICES[b.service];
  if (!s || s.kind !== 'membership' || s.plan !== MEMBER_OFFER.plan || !MEMBER_OFFER.tiers.includes(b.tier)) return false;
  return planTerm(b).months >= MEMBER_OFFER.minMonths;
}

export function membershipPlan(id) {
  return membership.plans.find((p) => p.id === id);
}
export const PAY_AHEAD = membership.payAhead;
// How many months a membership booking pays for. A 3-month commitment is paid in full up front:
// commit3 (sent by older copies of the form) and Home Spotless (3-month minimum) never bill monthly.
export function planTerm(b = {}) {
  const term = PAY_AHEAD.find((p) => p.key === b.term) || PAY_AHEAD[0];
  const home = SERVICES[b.service]?.plan === 'home';
  if (home && term.months < 3 && (b.tier === 'Spotless' || b.commit3)) return PAY_AHEAD.find((p) => p.months === 3);
  return term;
}

const int = (v, lo = 0, hi = 100000) => {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) return 0;
  return Math.min(hi, Math.max(lo, n));
};

// True if the YYYY-MM-DD date is a Saturday or Sunday.
export function isWeekend(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return false;
  const d = new Date(date + 'T00:00:00Z').getUTCDay();
  return d === 0 || d === 6;
}

// Build the price for a booking request. Returns line items, total, what is due now,
// and whether it can be paid online or needs a quote first.
export function quote(b = {}) {
  const s = SERVICES[b.service];
  const out = { lines: [], total: 0, dueNow: 0, payType: 'full', quoteOnly: false, monthly: false, notes: [], errors: [] };
  if (!s) { out.errors.push('Choose a service.'); return out; }
  out.monthly = !!s.monthly;
  const add = (label, amount) => { if (amount) out.lines.push({ label, amount: Math.round(amount) }); };
  let sqm = int(b.sqm, 0, 100000);
  // Older copies of the form send a Home size band instead of the sqm.
  if (!sqm && b.service === 'membership_home' && b.band !== '' && b.band != null) sqm = [25, 40, 55, 100, 160][int(b.band, 0, 4)];
  let base = 0;

  switch (s.kind) {
    case 'sqm': {
      if (!sqm) { out.errors.push('Enter the floor area in sqm.'); break; }
      if (s.base) {
        base = oneTimePrice(b.service, sqm, b.bathrooms); add(`${s.label}: ${sqm} sqm, ${bathText(b.bathrooms)}`, base);
        const off = b.service === 'deep' ? firstCleanDiscount(sqm, b.bathrooms) : 0;
        if (off) { add(FIRST_CLEAN.label, -off); base -= off; }
        break;
      }
      const rate = b.isClinic && s.clinicRate ? s.clinicRate : s.rate;
      const raw = rate * sqm;
      base = raw <= s.min ? s.min : r90(raw);
      add(`${s.label}: ${sqm} sqm × ${peso(rate)}${raw <= s.min ? ` (minimum ${peso(s.min)})` : ''}`, base);
      break;
    }
    case 'quote': {
      out.quoteOnly = true;
      if (s.rate && sqm) {
        const raw = s.rate * sqm;
        out.estimate = raw <= s.min ? s.min : r90(raw);
        out.notes.push(`Estimate: ${peso(out.estimate)} for ${sqm} sqm, confirmed after we see photos.`);
      }
      break;
    }
    case 'junk': {
      const bulky = int(b.bulky, 0, 1000), sacks = int(b.sacks, 0, 1000);
      if (!bulky && !sacks) { out.errors.push('Enter how many bulky items or sacks we should take.'); break; }
      const load = junkLoad(bulky, sacks);
      if (!load) { out.quoteOnly = true; out.notes.push('This is more than one full truck. Send the request with photos and we reply with a fixed price.'); break; }
      if (load.quote) { out.quoteOnly = true; out.notes.push(`This is about a ${load.label.toLowerCase()}. Send the request with photos and we reply with a fixed price.`); break; }
      // Cement, tiles, soil and sand reach the truck's weight limit long before it looks full.
      if (b.heavy && load.id !== 'small') { out.quoteOnly = true; out.notes.push('Construction debris above a small load is priced by weight. Send the request with photos and we reply with a fixed price.'); break; }
      base = load.price; add(`Junk removal, ${load.label.toLowerCase()}: ${junkText({ bulky, sacks })}`, base);
      out.feeNote = JUNK.feeNote; out.notes.push(out.feeNote);
      break;
    }
    case 'airbnb': {
      const u = AIRBNB[b.unit];
      if (!u) { out.errors.push('Choose the unit size.'); break; }
      base = u[1]; add(`Airbnb turnover: ${u[0]}`, base);
      if (b.linen) { add('Linen exchange', 320); base += 320; }
      if (b.backToBack) { add('Back-to-back check-out and check-in', 200); base += 200; }
      break;
    }
    case 'rooms': {
      const n = int(b.rooms, 0, 50);
      if (!n) { out.errors.push('Enter the number of rooms.'); break; }
      base = n * s.price; add(`${s.label}: ${n} × ${peso(s.price)}`, base);
      break;
    }
    case 'pw': {
      if (!sqm) { out.errors.push('Enter the area to wash in sqm.'); break; }
      const raw = s.setup + s.rate * sqm;
      base = s.min && raw <= s.min ? s.min : r90(raw);
      add(`${s.label}: ${peso(s.setup)} set-up + ${sqm} sqm × ${peso(s.rate)}`, base);
      if (b.moss) { const m = 15 * sqm; add(`Moss or algae treatment: ${sqm} sqm × ₱15`, m); base += m; }
      if (s.stains) { const n = int(b.stains, 0, 20); if (n) { add(`Oil stain treatment × ${n}`, n * 300); base += n * 300; } }
      break;
    }
    case 'cars': {
      const cars = carList(b.cars);
      if (!cars.length) { out.errors.push('Add at least one car.'); break; }
      for (const c of cars) { base += carLines(c, add); }
      if (cars.length === 1) { add('Call-out for a single car', CAR_CALLOUT); base += CAR_CALLOUT; }
      break;
    }
    case 'carplan': {
      const c = CAR[b.carType];
      if (!c) { out.errors.push('Choose the vehicle type.'); break; }
      base = c.plan; add(`Monthly car plan, 4 washes: ${c.label}`, base);
      break;
    }
    case 'vhc': {
      const p = VHC[b.plan];
      if (!p) { out.errors.push('Choose a Vacant House Care plan.'); break; }
      base = p[1]; add(`Vacant House Care ${p[0]}`, base);
      if (sqm > 150) { const extra = r90(p[1] * 1.25) - p[1]; add('Home over 150 sqm (+25%)', extra); base += extra; }
      break;
    }
    case 'fixed': base = s.price; add(s.label, base); break;
    case 'lotcut': {
      if (!sqm) { out.errors.push('Enter the lot size in sqm.'); break; }
      const raw = 1490 + 12 * Math.max(0, sqm - 100);
      base = sqm <= 100 ? 1490 : r90(raw);
      add(`Lot grass cutting: ${sqm} sqm${sqm > 100 ? ` (₱1,490 + ${sqm - 100} sqm × ₱12)` : ''}`, base);
      break;
    }
    case 'lotplan': {
      if (!sqm) { out.errors.push('Enter the lot size in sqm.'); break; }
      if (sqm > 500) { out.quoteOnly = true; out.notes.push('Lots over 500 sqm are quoted after we see photos.'); break; }
      const small = sqm <= 200;
      base = small ? 2990 : 4990; add(`Lot Care Plan, ${small ? 'up to 200' : '201–500'} sqm`, base);
      if (b.rainyCut) { const e = small ? 1490 : 2490; add('Second rainy-season cut (June to October)', e); base += e; }
      break;
    }
    case 'membership': {
      const plan = membershipPlan(s.plan);
      const tier = plan && plan.tiers.find((t) => t.name === b.tier);
      const home = plan?.id === 'home';
      const band = int(b.band, -1, 10);
      if (!tier) { out.errors.push('Choose Tidy, Fresh or Spotless.'); break; }
      if (home && !sqm) { out.errors.push('Enter the floor area in sqm.'); break; }
      if (home && sqm > plan.maxSqm) { out.errors.push(`For homes over ${plan.maxSqm} sqm, message us for a Custom plan price.`); break; }
      if (!home && (band < 0 || !tier.prices[band])) { out.errors.push(`Choose the ${plan.sizeLabel.toLowerCase()}.`); break; }
      const monthly = home ? homePlanPrice(tier, sqm, b.bathrooms) : tier.prices[band][0];
      const size = home ? `${sqm} sqm, ${bathText(b.bathrooms)}` : plan.bands[band];
      const term = planTerm(b);
      out.months = term.months;
      out.perMonth = monthly;
      add(`${s.label} ${tier.name}: ${size} (${tier.visits})`, monthly);
      base = monthly;
      if (term.months > 1) {
        const full = monthly * term.months;
        out.lines = [{ label: `${s.label} ${tier.name}: ${size} (${tier.visits}), ${term.months} months × ${peso(monthly)}`, amount: full }];
        const disc = term.discount ? full - r90(full * (1 - term.discount)) : 0;
        if (disc) out.lines.push({ label: `Pay-ahead discount (${Math.round(term.discount * 100)}%)`, amount: -disc });
        out.notes.push(`All ${term.months} months are paid before the first visit.`);
        base = full - disc;
      }
      if (offerApplies(b)) {
        const worth = deepCleanWorth(sqm, b.bathrooms);
        out.lines.push({ label: MEMBER_OFFER.label, amount: 0, worth });
        out.memberOffer = { label: MEMBER_OFFER.label, worth };
      } else if (plan.id === 'home' && tier.name === 'Spotless') out.notes.push(SPOTLESS_DEEP_NOTE);
      else if (home) out.notes.push('Pay 3 months up front and your first visit is a free deep clean.');
      break;
    }
  }

  // Car wash added to a cleaning visit (no call-out fee).
  if (s.car && !out.quoteOnly) {
    for (const c of carList(b.cars)) base += carLines(c, add);
  }
  // Home add-ons.
  if (s.addons && b.addons && typeof b.addons === 'object') {
    for (const a of HOME_ADDONS) {
      const n = a.perUnit ? int(b.addons[a.id], 0, a.max) : (b.addons[a.id] ? 1 : 0);
      if (n) { add(a.perUnit ? `${a.label} × ${n}` : a.label, a.price * n); base += a.price * n; }
    }
  }

  if (out.errors.length || out.quoteOnly) return out;

  // Transport outside the six launch areas.
  if (isOutside(b.barangay)) {
    if (s.kind === 'membership' && s.plan === 'home') {
      // Home plans: every visit in the months being paid. The pay-ahead discount does not apply to transport.
      const perMonth = membershipPlan('home').tiers.find((t) => t.name === b.tier).rate.visits;
      const visits = perMonth * out.months;
      add(`Transport outside our six areas: ${visits} visits × ${peso(TRANSPORT_OUTSIDE)}`, visits * TRANSPORT_OUTSIDE); base += visits * TRANSPORT_OUTSIDE;
    } else {
      if (s.monthly) { out.quoteOnly = true; out.notes.push(`Outside our six areas, transport is ₱${TRANSPORT_OUTSIDE} a visit on top of the plan. Send the request and we will reply with the total.`); return out; }
      add('Transport outside our six areas', TRANSPORT_OUTSIDE); base += TRANSPORT_OUTSIDE;
    }
  }

  out.total = Math.round(base);
  if (s.monthly) { out.payType = 'monthly'; out.dueNow = out.total; }
  else {
    out.dueNow = depositFor(out.total);
    out.payType = out.dueNow < out.total ? 'deposit' : 'full';
  }
  return out;
}

function carList(cars) {
  if (!Array.isArray(cars)) return [];
  return cars.filter((c) => c && CAR[c.type]).slice(0, 6);
}
function carLines(c, add) {
  const t = CAR[c.type];
  add(`Car wash, vacuum and wipe-down: ${t.label}`, t.wash);
  return t.wash;
}

export const PAY_LABEL = {
  full: 'Pay in full now',
  deposit: '30% deposit now, balance after you check the work',
  monthly: 'Pay the plan now',
};
