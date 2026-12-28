import biz from '../data/business.json';
import { contact, sameAs } from './contact';
import { shareImage } from './images';

/** Every place we serve, for schema.org areaServed. */
export const areaServed = [
  ...biz.areas.map((a) => ({ '@type': 'Place', name: `${a}, ${biz.city}` })),
  { '@type': 'Place', name: 'North Caloocan, Caloocan' },
  { '@type': 'City', name: biz.city },
];

export const businessId = (site: URL) => new URL('/#business', site).href;

/** Short reference to the business, for pages that already carry the full record. */
export const provider = (site: URL) => ({ '@type': 'LocalBusiness', '@id': businessId(site), name: biz.name, url: new URL('/', site).href, telephone: biz.phone });

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The full business record. The street address is left out on purpose: customers are served at home. */
export async function business(site: URL) {
  const photo = await shareImage(site, 'about-cleaner');
  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': businessId(site),
    name: biz.name,
    slogan: biz.tagline,
    description: biz.description,
    url: new URL('/', site).href,
    logo: new URL('/icons/icon-512.png', site).href,
    image: photo.url,
    foundingDate: biz.foundingDate,
    ...(contact.phone ? { telephone: contact.phone } : {}),
    email: biz.email,
    priceRange: biz.priceRange,
    currenciesAccepted: 'PHP',
    paymentAccepted: biz.paymentAccepted,
    openingHoursSpecification: [
      { '@type': 'OpeningHoursSpecification', dayOfWeek: days, opens: '07:00', closes: '21:00' },
      ...biz.closedDates.map((d) => ({ '@type': 'OpeningHoursSpecification', validFrom: d, validThrough: d, opens: '00:00', closes: '00:00' })),
    ],
    address: { '@type': 'PostalAddress', addressLocality: biz.city, addressRegion: 'Metro Manila', addressCountry: 'PH' },
    areaServed,
    ...(contact.gbp ? { hasMap: contact.gbp } : {}),
    ...(sameAs.length ? { sameAs } : {}),
  };
}

export const breadcrumbs = (site: URL, items: [string, string][]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [['Home', '/'], ...items].map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: new URL(url, site).href })),
});
