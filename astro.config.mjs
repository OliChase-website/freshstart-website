// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { readdirSync, readFileSync } from 'node:fs';

// Change SITE_URL if the domain changes (also update src/data/business.json and public/robots.txt).
const SITE_URL = 'https://freshstartcleaningqc.com';

// Keep the Guides index out of the sitemap while every guide is still a draft (the page is noindex then).
const publishedGuides = readdirSync('./src/content/blog')
  .filter((f) => f.endsWith('.md'))
  .filter((f) => !/^draft:\s*true\s*$/m.test(readFileSync(`./src/content/blog/${f}`, 'utf8')));

// Real change dates for the guides only (from their front matter); other pages carry no date rather than a false one.
const guideDates = Object.fromEntries(publishedGuides.map((f) => {
  const t = readFileSync(`./src/content/blog/${f}`, 'utf8');
  const d = t.match(/^updated:\s*(\S+)/m) || t.match(/^date:\s*(\S+)/m);
  return [`${SITE_URL}/blog/${f.replace(/\.md$/, '')}/`, d ? d[1] : undefined];
}));

export default defineConfig({
  site: SITE_URL,
  trailingSlash: 'always',
  integrations: [
    sitemap({
      serialize: (item) => (guideDates[item.url] ? { ...item, lastmod: new Date(guideDates[item.url]).toISOString() } : item),
      filter: (page) => (publishedGuides.length > 0 || !page.endsWith('/blog/')) && !page.endsWith('/booking/') && !/\/(app|crew)\//.test(new URL(page).pathname),
    }),
  ],
});
