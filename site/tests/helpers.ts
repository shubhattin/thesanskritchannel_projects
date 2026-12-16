import { type Browser, type Page, expect } from '@playwright/test';

export const TOPCOAT = process.env.TOPCOAT_URL ?? 'http://127.0.0.1:4322';
export const SVELTE = process.env.SVELTE_URL ?? 'http://127.0.0.1:4331';
export const SITES = [
  ['topcoat', TOPCOAT],
  ['svelte', SVELTE]
] as const;

/** Opens `path` on both sites in fresh contexts (own cookies), with hydration settled. */
export async function open_both(
  browser: Browser,
  path: string,
  cookies: Record<string, string> = {},
  allow_error = false
) {
  const pages: Page[] = [];
  for (const [, base] of SITES) {
    const context = await browser.newContext();
    const url = new URL(base);
    await context.addCookies(
      Object.entries(cookies).map(([name, value]) => ({ name, value, domain: url.hostname, path: '/' }))
    );
    const page = await context.newPage();
    const response = await page.goto(base + path, { waitUntil: 'networkidle' });
    if (!allow_error) expect(response?.status(), `${base}${path}`).toBeLessThan(400);
    pages.push(page);
  }
  return pages as [Page, Page];
}

export const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

export async function texts(page: Page, selector: string) {
  return (await page.locator(selector).allInnerTexts()).map(norm);
}

/** Visible innerText of the elements matching `selector`. */
export async function visible_texts(page: Page, selector: string) {
  return page.$$eval(selector, (els) =>
    els
      .filter((e) => (e as HTMLElement).offsetParent !== null)
      .map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim())
  );
}

export async function same(pages: [Page, Page], read: (p: Page) => Promise<unknown>) {
  const [a, b] = await Promise.all(pages.map(read));
  expect(a, 'topcoat vs svelte').toEqual(b);
  return a;
}

/** Opens a select by its trigger and picks the option with `label`. */
export async function choose(page: Page, trigger: string, label: string) {
  await page.locator(trigger).first().click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

export async function close_both(pages: Page[]) {
  for (const p of pages) await p.context().close();
}
