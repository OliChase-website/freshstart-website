// Every service shown in the customer app, in one place: the home screen and step 1 of /app/book/ both read this.
// The build fails if a service in src/lib/pricing.js is missing here, so the app can't fall behind the website.
import { SERVICES, AIRBNB, CAR, CAR_CALLOUT, VHC, membershipPlan, peso, quote } from '../lib/pricing.js';
export type AppService = { id: string; label: string; icon: string; from?: string };
const web = ['membership_business', 'village', 'other']; // these open the full website form
const S = SERVICES as any;
const min = (id: string) => peso(S[id].min);
const business = Math.min(...(membershipPlan('business') as any).tiers.flatMap((t: any) => t.prices.map((x: any) => x[0])));
const lot = (id: string) => peso(quote({ service: id, sqm: 1 }).total);

// The three main choices, shown as large rows.
export const MAIN: { id: string; label: string; sub: string }[] = [
  { id: 'standard', label: 'Home cleaning', sub: 'A regular clean of every room' },
  { id: 'deep', label: 'Deep clean', sub: 'Kitchen and bathroom scrubbed' },
  { id: 'moveout', label: 'Move-in or move-out', sub: 'For an empty home' },
];
// Other one-time services. Monthly plans are kept apart: one-time jobs and plans are never listed together.
export const ONCE: AppService[] = [
  { id: 'junk', label: 'Junk removal', icon: 'junk', from: min('junk') },
  { id: 'postreno', label: 'Post-renovation clean', icon: 'postreno', from: min('postreno') },
  { id: 'afterparty', label: 'After-party clean-up', icon: 'afterparty', from: min('afterparty') },
  { id: 'airbnb', label: 'Airbnb turnover', icon: 'airbnb', from: peso(AIRBNB.studio[1]) },
  { id: 'room', label: 'Boarding house rooms', icon: 'room', from: `${peso(S.room.price)} a room` },
  { id: 'office_visit', label: 'Office, shop or clinic visit', icon: 'office', from: min('office_visit') },
  { id: 'office_std', label: 'Office one-time clean', icon: 'office', from: min('office_std') },
  { id: 'office_deep', label: 'Office deep clean', icon: 'deep', from: min('office_deep') },
  { id: 'driveway', label: 'Driveway or garage washing', icon: 'pressure', from: min('driveway') },
  { id: 'wall', label: 'Wall, fence or gate washing', icon: 'pressure', from: `${peso(S.wall.setup)} + ${peso(S.wall.rate)}/sqm` },
  { id: 'carwash', label: 'Car wash at home', icon: 'car', from: `${peso(CAR.sedan.wash + CAR_CALLOUT)} for one car` },
  { id: 'lotcut', label: 'Grass cutting', icon: 'grass', from: lot('lotcut') },
  { id: 'lotclear', label: 'Overgrown lot clearing', icon: 'grass', from: min('lotclear') },
  { id: 'inspection', label: 'Rented-unit inspection', icon: 'property', from: peso(S.inspection.price) },
  { id: 'village', label: 'Village garbage collection', icon: 'junk' },
  { id: 'other', label: 'Something else', icon: 'more' },
];
// Monthly plans besides the weekly home cleaning plan.
export const PLANS: AppService[] = [
  { id: 'membership_business', label: 'Business cleaning plan', icon: 'office', from: `${peso(business)} a month` },
  { id: 'carplan', label: 'Monthly car wash plan', icon: 'car', from: `${peso(CAR.sedan.plan)} a month` },
  { id: 'vhc', label: 'Vacant House Care', icon: 'property', from: `${peso(VHC.basic[1])} a month` },
  { id: 'lotplan', label: 'Lot Care Plan', icon: 'grass', from: `${lot('lotplan')} a month` },
];
export const inApp = (id: string) => !web.includes(id);
export const hrefOf = (id: string) => (inApp(id) ? `/app/book/?service=${id}` : `/book/?service=${id}&source=app`);

const shown = new Set(['membership_home', ...MAIN.map((s) => s.id), ...ONCE.map((s) => s.id), ...PLANS.map((s) => s.id)]);
const missing = Object.keys(S).filter((id) => !shown.has(id));
if (missing.length) throw new Error(`Add these services to src/app/services.ts so the app shows them: ${missing.join(', ')}`);
