import { expect, test } from '@playwright/test';
import { choose, close_both, norm, open_both, same, texts, visible_texts } from './helpers';

const CARD_NAMES = 'main a[href^="/"] p.text-xl';
const SUMMARY = 'main p.text-xs:has-text("Showing")';
const LINES = 'main [id^="L-"]';
const SCRIPT_TRIGGER = 'main button[data-slot="select-trigger"]';

test('home: featured texts, latest lekha, title', async ({ browser }) => {
  const pages = await open_both(browser, '/');
  await same(pages, (p) => p.title());
  await same(pages, (p) => texts(p, '#texts a'));
  await same(pages, (p) => texts(p, '[aria-labelledby="lekha-latest-heading"] li'));
  await same(pages, (p) => p.locator('meta[name="description"]').getAttribute('content'));
  await close_both(pages);
});

test('home in Telugu (cookie) is server-rendered in Telugu', async ({ browser }) => {
  const pages = await open_both(browser, '/', { site_script_id: '2' });
  const names = await same(pages, (p) => texts(p, '#texts a p.text-xl'));
  expect(JSON.stringify(names)).toMatch(/[ఀ-౿]/);
  await same(pages, (p) => p.locator('#texts a p.text-xl').first().getAttribute('class'));
  await close_both(pages);
});

test('texts: list, search, ranking and empty state', async ({ browser }) => {
  const pages = await open_both(browser, '/texts');
  await same(pages, (p) => visible_texts(p, CARD_NAMES));
  await same(pages, (p) => texts(p, SUMMARY));
  for (const query of ['gita', 'rama', 'राम', 'lahari', 'veda', 'zzzz']) {
    await Promise.all(pages.map((p) => p.fill('input[aria-label="Search texts"]', query)));
    await Promise.all(pages.map((p) => p.waitForTimeout(400)));
    await same(pages, (p) => visible_texts(p, CARD_NAMES));
    await same(pages, (p) => visible_texts(p, SUMMARY));
    await same(pages, (p) => visible_texts(p, 'main [data-slot="empty-title"]'));
  }
  await close_both(pages);
});

test('texts: transliteration typing (Alt+X) in Telugu', async ({ browser }) => {
  const pages = await open_both(browser, '/texts', { site_script_id: '2' });
  for (const p of pages) {
    const input = p.locator('input[aria-label="Search texts"]');
    await input.click();
    await p.keyboard.press('Alt+x');
    await expect(p.locator('button[role="switch"]').first()).toHaveAttribute('aria-checked', 'true');
    await p.keyboard.type('rAma', { delay: 60 });
    await p.waitForTimeout(500);
  }
  const value = await same(pages, (p) => p.inputValue('input[aria-label="Search texts"]'));
  expect(value).toMatch(/[ఀ-౿]/);
  await same(pages, (p) => visible_texts(p, CARD_NAMES));
  await close_both(pages);
});

test('texts: script selector switches names in the browser and sets the cookie', async ({ browser }) => {
  const pages = await open_both(browser, '/texts');
  for (const p of pages) await choose(p, SCRIPT_TRIGGER, 'Kannada');
  await Promise.all(pages.map((p) => p.waitForTimeout(800)));
  const names = await same(pages, (p) => visible_texts(p, CARD_NAMES));
  expect(JSON.stringify(names)).toMatch(/[ಀ-೿]/);
  await same(pages, (p) => p.locator(CARD_NAMES).first().getAttribute('class'));
  await same(pages, async (p) => (await p.context().cookies()).find((c) => c.name === 'site_script_id')?.value);
  await same(pages, (p) => texts(p, SCRIPT_TRIGGER));
  await close_both(pages);
});

test('select keyboard: arrows + Enter pick an option, Escape closes', async ({ browser }) => {
  const pages = await open_both(browser, '/texts');
  for (const p of pages) {
    await p.locator(SCRIPT_TRIGGER).first().focus();
    await p.keyboard.press('Enter');
    await expect(p.getByRole('option', { name: 'Devanagari', exact: true })).toBeVisible();
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    await expect(p.getByRole('option', { name: 'Devanagari', exact: true })).toBeHidden();
  }
  await same(pages, (p) => texts(p, SCRIPT_TRIGGER));
  for (const p of pages) {
    await p.locator(SCRIPT_TRIGGER).first().click();
    await p.keyboard.press('Escape');
    await expect(p.getByRole('option', { name: 'Devanagari', exact: true })).toBeHidden();
  }
  await close_both(pages);
});

test('reader: project root lists sections', async ({ browser }) => {
  const pages = await open_both(browser, '/bhagavadgita');
  await same(pages, (p) => p.title());
  await same(pages, (p) => texts(p, 'main h1'));
  await same(pages, (p) => texts(p, 'nav[aria-label="Breadcrumb"]'));
  await same(pages, (p) => texts(p, 'main .grid a, main .grid [aria-disabled]'));
  await close_both(pages);
});

test('reader: leaf text, prev/next, breadcrumb', async ({ browser }) => {
  const pages = await open_both(browser, '/bhagavadgita/chapter-2');
  await same(pages, (p) => p.title());
  await same(pages, (p) => texts(p, 'main h1'));
  await same(pages, (p) => texts(p, 'nav[aria-label="Breadcrumb"]'));
  await same(pages, (p) => texts(p, 'nav[aria-label="Previous and next texts"]'));
  await same(pages, (p) => texts(p, LINES));
  await same(pages, (p) => p.locator('link[rel="canonical"]').getAttribute('href').then((h) => new URL(h!).pathname));
  await close_both(pages);
});

test('reader: script switch transliterates lines, heading and title', async ({ browser }) => {
  const pages = await open_both(browser, '/bhagavadgita/chapter-2');
  for (const p of pages) await choose(p, SCRIPT_TRIGGER, 'Normal');
  await Promise.all(pages.map((p) => p.waitForTimeout(1200)));
  const lines = await same(pages, (p) => texts(p, LINES));
  expect(lines[0]).toMatch(/[a-zA-Z]/);
  await same(pages, (p) => texts(p, 'main h1'));
  await same(pages, (p) => visible_texts(p, 'main h1 + p'));
  await same(pages, (p) => p.title());
  await same(pages, (p) => texts(p, 'nav[aria-label="Previous and next texts"]'));
  await close_both(pages);
});

test('reader: translation select loads the translation (and its script)', async ({ browser }) => {
  const pages = await open_both(browser, '/bhagavadgita/chapter-1');
  const triggers = 'main button[data-slot="select-trigger"]';
  for (const p of pages) await choose(p, `${triggers} >> nth=1`, 'Telugu');
  await Promise.all(pages.map((p) => p.waitForTimeout(1500)));
  const lines = await same(pages, (p) => texts(p, LINES));
  expect(lines[0]).toMatch(/[ఀ-౿]/);
  await same(pages, (p) => texts(p, triggers));
  await same(pages, async (p) =>
    (await p.context().cookies()).filter((c) => c.name.startsWith('site_')).map((c) => `${c.name}=${c.value}`).sort()
  );
  // Reload: the server renders the saved choice.
  await Promise.all(pages.map((p) => p.reload({ waitUntil: 'networkidle' })));
  await same(pages, (p) => texts(p, LINES));
  await close_both(pages);
});

test('reader: jump dialog search and close', async ({ browser }) => {
  const pages = await open_both(browser, '/bhagavadgita/chapter-2');
  for (const p of pages) {
    await p.getByRole('button', { name: /^All \d+/ }).first().click();
    await expect(p.getByRole('dialog')).toBeVisible();
  }
  await same(pages, (p) => visible_texts(p, '[role="dialog"] li'));
  await same(pages, (p) => texts(p, '[role="dialog"] h2, [role="dialog"] [data-slot="dialog-title"]').then((t) => t.slice(0, 1)));
  for (const p of pages) await p.locator('[role="dialog"] input').fill('karma');
  await Promise.all(pages.map((p) => p.waitForTimeout(500)));
  await same(pages, (p) => visible_texts(p, '[role="dialog"] li'));
  for (const p of pages) {
    await p.keyboard.press('Escape');
    await expect(p.getByRole('dialog')).toBeHidden();
  }
  await close_both(pages);
});

test('reader: multimedia panel tabs and filters', async ({ browser }) => {
  const pages = await open_both(browser, '/saundarya-lahari');
  await same(pages, (p) => texts(p, 'main h3:has-text("Multimedia Resources") + span'));
  for (const p of pages) await p.getByRole('button', { name: /Multimedia Resources/ }).click();
  await Promise.all(pages.map((p) => p.waitForTimeout(400)));
  const tabs = await same(pages, (p) => visible_texts(p, 'main .rounded-lg.bg-muted\\/50 button'));
  expect(tabs.length).toBeGreaterThan(0);
  const items = 'main .max-h-120 a, main .max-h-120 .group.rounded-xl';
  await same(pages, (p) => visible_texts(p, items));
  for (const tab of tabs.slice(1, 3) as string[]) {
    const label = tab.replace(/\s*\d+$/, '');
    for (const p of pages) await p.locator('main .rounded-lg.bg-muted\\/50 button', { hasText: label }).first().click();
    await Promise.all(pages.map((p) => p.waitForTimeout(300)));
    await same(pages, (p) => visible_texts(p, items));
  }
  await close_both(pages);
});

test('lekha list: search, sort, tags', async ({ browser }) => {
  const pages = await open_both(browser, '/lekha');
  const titles = 'main ul li h2';
  await same(pages, (p) => visible_texts(p, titles));
  await same(pages, (p) => texts(p, SUMMARY));
  for (const p of pages) await choose(p, '#lekha-sort-order', 'Oldest');
  await Promise.all(pages.map((p) => p.waitForTimeout(300)));
  await same(pages, (p) => visible_texts(p, titles));
  for (const p of pages) await p.fill('input[aria-label="Search lekha posts"]', 'harsha');
  await Promise.all(pages.map((p) => p.waitForTimeout(400)));
  await same(pages, (p) => visible_texts(p, titles));
  for (const p of pages) await p.fill('input[aria-label="Search lekha posts"]', '');
  // Tag filter via the popover.
  for (const p of pages) {
    await p.locator('#lekha-tag-filter').click();
    await p.locator('[data-slot="popover-content"] label').first().click();
    await p.keyboard.press('Escape');
  }
  await Promise.all(pages.map((p) => p.waitForTimeout(300)));
  await same(pages, (p) => texts(p, '#lekha-tag-filter'));
  await same(pages, (p) => visible_texts(p, titles));
  await same(pages, (p) => visible_texts(p, 'main span:has-text("Active tags:") ~ button'));
  await close_both(pages);
});

test('lekha post: markdown, code blocks and copy button', async ({ browser }) => {
  const pages = await open_both(browser, '/lekha/panchanga-calendar');
  await same(pages, (p) => p.title());
  await same(pages, (p) => texts(p, 'article header h1'));
  await same(pages, (p) => p.locator('[data-lekha-markdown]').innerText().then(norm));
  await same(pages, (p) => p.locator('[data-lekha-markdown] pre.shiki').count());
  await same(pages, (p) => p.locator('[data-lekha-markdown] button[aria-label="Copy code"]').count());
  await close_both(pages);
});

test('lekha post with <lipi>: script switch re-renders on the server', async ({ browser }) => {
  const pages = await open_both(browser, '/lekha/harsha-kk-17');
  await same(pages, (p) => p.locator('[data-lekha-markdown]').innerText().then(norm));
  for (const p of pages) await choose(p, 'article button[data-slot="select-trigger"]', 'Telugu');
  await Promise.all(pages.map((p) => p.waitForTimeout(1500)));
  const md = await same(pages, (p) => p.locator('[data-lekha-markdown]').innerText().then(norm));
  expect(md).toMatch(/[ఀ-౿]/);
  await close_both(pages);
});

test('header: mobile menu, theme switcher', async ({ browser }) => {
  const pages = await open_both(browser, '/support');
  for (const p of pages) {
    await p.getByRole('button', { name: 'Change Theme' }).first().click();
    await p.getByRole('button', { name: 'Light' }).first().click();
  }
  await same(pages, (p) => p.evaluate(() => [document.documentElement.className.includes('dark'), localStorage.getItem('tsc-site-theme')]));
  for (const p of pages) {
    await p.setViewportSize({ width: 390, height: 800 });
    await p.getByRole('button', { name: 'Open Menu' }).click();
  }
  await same(pages, (p) => visible_texts(p, '#mobile-navigation a, nav[aria-label="Mobile Navigation"] a'));
  await close_both(pages);
});

test('errors and redirects', async ({ browser }) => {
  const pages = await open_both(browser, '/no-such-text', {}, true);
  await same(pages, (p) => texts(p, 'main h1'));
  await same(pages, (p) => p.title());
  await close_both(pages);
  const moved = await open_both(browser, '/bhagavadgita/2');
  await same(moved, (p) => new URL(p.url()).pathname);
  await close_both(moved);
});

test('client navigation keeps the page working', async ({ browser }) => {
  const pages = await open_both(browser, '/');
  for (const p of pages) {
    await p.locator('header a[href="/texts"]').first().click();
    await p.waitForURL('**/texts');
    await p.fill('input[aria-label="Search texts"]', 'gita');
    await p.waitForTimeout(400);
  }
  await same(pages, (p) => visible_texts(p, CARD_NAMES));
  await close_both(pages);
});
