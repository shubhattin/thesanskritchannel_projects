import { isSpecialLang } from 'shiki/core';
import { bundledLanguages, createHighlighter, type LekhaBundledLang } from './lekhaShikiBundle';
import { LEKHA_SHIKI_LANGS } from './lekhaShikiLangs';
import { LEKHA_SHIKI_DUAL } from './lekhaShikiThemes';

/** Unknown fence languages are highlighted as this one. */
export const LEKHA_SHIKI_FALLBACK_LANG = 'markdown';

/**
 * Languages that highlight others inside them only when those are loaded too (Shiki's
 * `embeddedLangsLazy`), e.g. a js fence nested in a markdown one. They load the whole set.
 */
export const HOST_LANGS = new Set<LekhaBundledLang>([
  'astro',
  'markdown',
  'md',
  'mdx',
  'rb',
  'ruby',
  'svelte',
  'vue'
]);

const isBundledLang = (lang: string): lang is LekhaBundledLang =>
  Object.hasOwn(bundledLanguages, lang);

type LekhaHighlighter = Awaited<ReturnType<typeof createHighlighter>>;

/** Single highlighter for SSR + browser preview (`renderLekhaMarkdownToHtml`). */
let highlighterPromise: Promise<LekhaHighlighter> | undefined;

function getHighlighter(): Promise<LekhaHighlighter> {
  highlighterPromise ??= createHighlighter({
    themes: [LEKHA_SHIKI_DUAL.light, LEKHA_SHIKI_DUAL.dark],
    langs: []
  });
  // Do not keep a failed chunk load: the next render retries.
  highlighterPromise.catch(() => (highlighterPromise = undefined));
  return highlighterPromise;
}

/** The highlighter with the grammars `fence_langs` need; others stay unloaded. */
export async function getLekhaShikiHighlighter(
  fence_langs: Iterable<string>
): Promise<LekhaHighlighter> {
  const needed = new Set<LekhaBundledLang>();
  for (const fence_lang of fence_langs) {
    if (isSpecialLang(fence_lang)) continue;
    const lang = isBundledLang(fence_lang) ? fence_lang : LEKHA_SHIKI_FALLBACK_LANG;
    needed.add(lang);
    if (HOST_LANGS.has(lang)) for (const embedded of LEKHA_SHIKI_LANGS) needed.add(embedded);
  }
  const highlighter = await getHighlighter();
  if (needed.size > 0) await highlighter.loadLanguage(...needed);
  return highlighter;
}
