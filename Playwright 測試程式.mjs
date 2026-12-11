// Read-only Google Maps public list diagnostic. Node.js 20+ and playwright.
// Usage: node google-maps-playwright-test.mjs [public-list-url]
import { chromium } from 'playwright';
import fs from 'node:fs/promises';

const DEFAULT_URL = 'https://maps.app.goo.gl/CVjYEDiXA9aLWe4z6';
const input = process.argv[2] || DEFAULT_URL;
const url = new URL(input);
if (url.protocol !== 'https:' || !['maps.app.goo.gl', 'www.google.com', 'google.com'].includes(url.hostname)) {
  throw new Error('Only HTTPS Google Maps links are accepted');
}
const browser = await chromium.launch({ headless: false });
const context = await browser.newContext({ locale: 'zh-TW', viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const results = new Map();
const normalize = s => (s || '').replace(/\s+/g, ' ').trim();

async function collect() {
  // Google Maps list entries are commonly rendered as cards containing an h3.
  // This is deliberately conservative: no speculative extraction from opaque RPC responses.
  const cards = await page.locator('div[role="article"], div[role="listitem"]').evaluateAll(nodes => nodes.map(node => {
    const heading = node.querySelector('h3, [role="heading"]');
    const anchor = node.querySelector('a[href*="/maps/place/"], a[href*="google.com/maps/place/"]');
    const name = (heading?.textContent || '').trim();
    const link = anchor?.href || null;
    return { name, link };
  }).filter(x => x.name && x.name.length >= 2 && x.name.length <= 200));
  for (const item of cards) {
    const name = normalize(item.name);
    if (!name) continue;
    results.set(item.link || name, { name, google_maps_url: item.link });
  }
  return cards.length;
}

try {
  console.log('Opening:', input);
  await page.goto(input, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(5000);
  console.log('Final URL:', page.url());
  console.log('Page title:', await page.title());
  console.log('If a consent screen appears, handle it manually in the browser.');
  // Do not automatically sign in or bypass access challenges.
  const feed = page.locator('[role="feed"]').first();
  console.log('Feed found:', await feed.count() > 0);
  let previous = -1;
  let stagnant = 0;
  for (let i = 0; i < 50; i++) {
    await collect();
    const count = results.size;
    console.log(`Scroll ${i + 1}: ${count} candidate places`);
    stagnant = count === previous ? stagnant + 1 : 0;
    previous = count;
    if (stagnant >= 6) break;
    if (await feed.count()) {
      await feed.evaluate(el => el.scrollBy(0, Math.max(650, el.clientHeight * 0.85)));
    } else {
      await page.mouse.move(450, 600);
      await page.mouse.wheel(0, 750);
    }
    await sleep(1200);
  }
  await collect();
  const data = {
    source_url: input,
    final_url: page.url(),
    page_title: await page.title(),
    extracted_count: results.size,
    expected_count_for_this_test: 88,
    complete: results.size === 88 ? 'count_only_not_verified' : false,
    places: [...results.values()],
    note: 'Best-effort DOM candidates. Verify each entry against the list; count alone does not prove correctness.'
  };
  await fs.writeFile('google-maps-list-results.json', JSON.stringify(data, null, 2), 'utf8');
  await page.screenshot({ path: 'google-maps-list-test.png', fullPage: false });
  console.log('Saved google-maps-list-results.json and google-maps-list-test.png');
} catch (error) {
  console.error('Test failed:', error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
