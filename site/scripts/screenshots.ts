/**
 * Side-by-side screenshots of the Topcoat site and the SvelteKit site (same states), for a
 * visual parity pass. Usage: `bun scripts/screenshots.ts <out-dir>` with both servers
 * running (TOPCOAT_URL / SVELTE_URL, defaults 127.0.0.1:4322 / :4331).
 */
import { chromium, type Page } from '@playwright/test';

const out = process.argv[2] ?? 'screenshots';
const sites = {
  topcoat: process.env.TOPCOAT_URL ?? 'http://127.0.0.1:4322',
  svelte: process.env.SVELTE_URL ?? 'http://127.0.0.1:4331'
};
type Shot = [name: string, path: string, act?: (p: Page) => Promise<void>];
const shots: Shot[] = [
  ['home', '/'],
  ['texts', '/texts'],
  ['lekha', '/lekha'],
  ['post', '/lekha/panchanga-calendar'],
  ['support', '/support'],
  ['root', '/bhagavadgita'],
  ['leaf', '/bhagavadgita/chapter-2'],
  ['select-open', '/texts', (p) => p.locator('main button[data-slot="select-trigger"]').first().click()],
  ['tools-menu', '/', (p) => p.getByRole('button', { name: 'Tools' }).hover()],
  ['theme-pop', '/', (p) => p.getByRole('button', { name: 'Change Theme' }).first().click()],
  ['jump', '/bhagavadgita/chapter-2', (p) => p.getByRole('button', { name: /^All \d+/ }).first().click()],
  ['media', '/saundarya-lahari', (p) => p.getByRole('button', { name: /Multimedia Resources/ }).click()],
  ['tags', '/lekha', (p) => p.locator('#lekha-tag-filter').click()]
];

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome' });
async function capture(file: string, url: string, options: Parameters<typeof browser.newContext>[0], act?: Shot[2]) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.addStyleTag({
    content: '*{animation-duration:0s!important;animation-delay:0s!important;caret-color:transparent!important}'
  });
  await page.waitForTimeout(300);
  if (act) {
    await act(page);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: `${out}/${file}` });
  await context.close();
}

for (const scheme of ['dark', 'light'] as const) {
  for (const [name, path, act] of shots) {
    for (const [site, base] of Object.entries(sites)) {
      await capture(`${scheme}-${name}-${site}.png`, base + path, { viewport: { width: 1280, height: 900 }, colorScheme: scheme }, act);
    }
  }
}
for (const [name, path] of [['home', '/'], ['leaf', '/bhagavadgita/chapter-2'], ['texts', '/texts']] as const) {
  for (const [site, base] of Object.entries(sites)) {
    await capture(`mobile-${name}-${site}.png`, base + path, {
      viewport: { width: 390, height: 844 },
      colorScheme: 'dark',
      isMobile: true,
      hasTouch: true
    });
  }
}
await browser.close();
console.log(`wrote ${out}`);
