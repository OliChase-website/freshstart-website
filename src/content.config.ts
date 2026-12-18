import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const faq = z.object({ q: z.string(), a: z.string() });

// One Markdown file per website service page. URLs are flat and keyword-led, e.g. "deep-cleaning-quezon-city".
const services = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/services' }),
  schema: z.object({
    url: z.string(),                       // path without slashes, e.g. "deep-cleaning-quezon-city"
    level: z.enum(['primary', 'secondary']).default('primary'),
    title: z.string().max(60),             // <title> tag (GBP doc rule: under 60 characters)
    description: z.string().max(155),      // meta description (under 155)
    h1: z.string(),
    hero: z.string(),                      // opening lines under the H1: what it is, who does it, what it costs
    short: z.string().optional(),          // one-line blurb for cards (falls back to hero)
    priceFrom: z.string(),                 // e.g. "From ₱2,890"
    gbp: z.string(),                       // GBP category or service it mirrors
    serviceType: z.string(),               // schema.org Service.serviceType
    offerPrice: z.number().optional(),     // lowest price for schema Offer
    menuLabel: z.string().optional(),
    order: z.number().default(50),
    draft: z.boolean().default(false),     // true = not published (service not available yet)
    faqs: z.array(faq).default([]),
    related: z.array(z.string()).default([]),
    book: z.string(),                      // pricing.js SERVICES id for the "Book online" button: /book/?service=<book>
    bookQuery: z.string().optional(),      // extra query string for the button, e.g. "tier=Fresh"
    planBox: z.boolean().default(false),   // groups the page under home cleaning on the home and prices pages
    gallery: z.array(z.string()).default([]), // extra image slots (src/data/images.json) shown after the copy
  }),
});

// One Markdown file per service-area page (e.g. /areas/fairview/). The playbook rule: publish an area
// page only once there are at least two real jobs (and ideally reviews) there, so they start as drafts.
const job = z.object({
  title: z.string(),            // "Deep clean of a 2BR townhouse"
  service: z.string(),          // service page url, e.g. "deep-cleaning-quezon-city"
  month: z.string(),            // "November 2026"
  summary: z.string(),          // 1-2 sentences: what was done, how long, what the client needed
  image: z.string().optional(), // optional image slot key in src/data/images.json
});
const areas = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/areas' }),
  schema: z.object({
    name: z.string(),                       // must match a name in business.json "areas"
    slug: z.string(),                       // page address: /areas/<slug>/
    title: z.string().max(60),
    description: z.string().max(155),
    h1: z.string(),
    hero: z.string(),
    services: z.array(z.string()).default([]), // the 3-4 services most booked there (service urls)
    city: z.string().default('Quezon City'),
    transportFee: z.number().default(0),    // pesos added per visit; 0 = transport included
    jobs: z.array(job).default([]),
    faqs: z.array(faq).default([]),
    draft: z.boolean().default(true),
  }),
});

const blog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),
  schema: z.object({
    title: z.string().max(70),
    description: z.string().max(165),
    h1: z.string(),
    date: z.coerce.date(),
    updated: z.coerce.date().optional(),
    draft: z.boolean().default(false),
    services: z.array(z.string()).default([]),
  }),
});

// Social posts are kept as files for planning and automation; they are NOT published as web pages.
const social = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/social' }),
  schema: z.object({
    platform: z.array(z.enum(['facebook', 'instagram', 'tiktok', 'gbp', 'viber'])),
    publishOn: z.coerce.date(),
    status: z.enum(['idea', 'draft', 'approved', 'posted']).default('draft'),
    link: z.string().optional(),
    image: z.string().optional(),
  }),
});

export const collections = { services, areas, blog, social };
