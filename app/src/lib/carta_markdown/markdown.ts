/**
 * Shared lekha markdown utilities for app (and future site DB loader).
 * Sanitize dangerous constructs, normalize markdown, transliterate <lipi>, expand <shloka>, render HTML.
 * Fenced code blocks use Shiki dual themes (`./code/`) in `renderLekhaMarkdownToHtml`, matching the Carta editor.
 * `<lipi-shloka>` is expanded only in `renderLekhaMarkdownToHtml`. For save/format,
 * `formatMarkdownSource` isolates intact `<lipi-shloka>` blocks (and their adjacent newlines)
 * before remark-stringify so inner blank lines and following-line adjacency are not corrupted.
 *
 * Uses `dompurify` + `linkedom` on the server (not `isomorphic-dompurify` / jsdom) so Vercel's NFT
 * bundler does not follow jsdom's optional `canvas` peer, which is often missing and breaks `realpath`.
 * `linkedom`, Shiki and its grammars load on first use; `linkedom` never reaches the browser bundle.
 */
import createDOMPurify from 'dompurify';
import type { Config, WindowLike } from 'dompurify';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkStringify from 'remark-stringify';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import rehypeShikiFromHighlighter from '@shikijs/rehype/core';
import type { script_list_type } from '../../state/lang_list';
import { expandCartaStyleVideoEmbedsInMarkdown } from './video/cartaVideoEmbeds';
import { expandShlokaSpansInMarkdown, stripShlokaTagsFromHtml } from './shloka/shlokaMarkdown';
import { transliterate } from 'lipilekhika';
import {
  expandLipiShlokaCompoundTags,
  isolateLipiShlokaBlocksForRemarkFormat,
  restoreLipiShlokaBlocksAfterRemarkFormat
} from './lipi_shloka/lipiShlokaMarkdown';
import {
  stripLipiTagsFromHtml,
  transliterateLipiSpansInMarkdown,
  transliterateWholeMarkdown
} from './lipi/lipiMarkdown';
import { getLekhaShikiHighlighter, LEKHA_SHIKI_FALLBACK_LANG } from './code/lekhaShikiHighlighter';
import { LEKHA_SHIKI_DUAL } from './code/lekhaShikiThemes';
import { lekhaUrlSlugify } from './lekhaUrlSlug';

export { expandCartaStyleVideoEmbedsInMarkdown };
export { LEKHA_SHIKI_DUAL, LEKHA_SHIKI_LANGS } from './code';
export {
  expandShlokaSpansInMarkdown,
  stripShlokaTagsFromHtml,
  SHLOKA_TAG_RE
} from './shloka/shlokaMarkdown';
export {
  expandLipiShlokaCompoundTags,
  isolateLipiShlokaBlocksForRemarkFormat,
  restoreLipiShlokaBlocksAfterRemarkFormat,
  LIPI_SHLOKA_BLOCK_RE
} from './lipi_shloka/lipiShlokaMarkdown';
export type { LipiShlokaFormatBlock } from './lipi_shloka/lipiShlokaMarkdown';

/**
 * Best-effort cleanup of raw markdown source (nested tags and parser quirks can bypass this).
 * Not a security boundary — final HTML must be sanitized (see `renderLekhaMarkdownToHtml`).
 */
export function removeDangerousTagsFromMarkdownSource(md: string) {
  let out = md;
  out = out.replace(/<\s*script\b[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, '');
  out = out.replace(/<\s*style\b[^>]*>[\s\S]*?<\s*\/\s*style\s*>/gi, '');
  out = out.replace(/<\s*noscript\b[^>]*>[\s\S]*?<\s*\/\s*noscript\s*>/gi, '');
  out = out.replace(
    /<\s*(iframe|object|embed|link|meta|base)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi,
    ''
  );
  out = out.replace(/<\s*(iframe|object|embed|link|meta|base)\b[^>]*\/?>/gi, '');
  out = out.replace(/<\s*\/\s*(iframe|object|embed)\s*>/gi, '');
  out = out.replace(/\]\(\s*javascript:/gi, '](');
  out = out.replace(/\]\(\s*data:/gi, '](');
  return out;
}

/** DOMPurify config: keep `<lipi>`, inline styles, typical content markup, video embed HTML (`cartaVideoEmbeds`). */
const PREVIEW_HTML_PURIFY: Config = {
  ADD_TAGS: ['lipi', 'iframe', 'u', 'div'],
  ADD_ATTR: [
    'style',
    'target',
    'rel',
    'href',
    'alt',
    'title',
    'colspan',
    'rowspan',
    'class',
    'src',
    'width',
    'height',
    'frameborder',
    'allow',
    'allowfullscreen',
    'loading',
    'referrerpolicy'
  ]
};

type DomPurify = ReturnType<typeof createDOMPurify>;

let browser_purify: DomPurify | undefined;
let server_purify: DomPurify | undefined;

const get_browser_purify = (): DomPurify => (browser_purify ??= createDOMPurify(window));

async function get_dom_purify(): Promise<DomPurify> {
  // Build-time constant: the browser bundle drops this branch, and `linkedom` with it.
  if (!import.meta.env.SSR) return get_browser_purify();
  if (!server_purify) {
    const { parseHTML } = await import('linkedom/worker');
    const linkedom_window: unknown = parseHTML('<!DOCTYPE html><html><body></body></html>');
    // SAFETY: linkedom's parseHTML always returns a DOM-like window that satisfies dompurify's
    // WindowLike contract; it only lacks a nominal WindowLike type annotation.
    server_purify = createDOMPurify(linkedom_window as WindowLike);
  }
  return server_purify;
}

export async function sanitizeRenderedHtmlForPreview(html: string) {
  return (await get_dom_purify()).sanitize(html, PREVIEW_HTML_PURIFY);
}

/** Carta / editor HTML sanitizer hook (same policy as preview). Browser only: Carta needs it sync. */
export function cartaHtmlSanitizer(dirty: string) {
  return get_browser_purify().sanitize(dirty, PREVIEW_HTML_PURIFY);
}

type HastRoot = Parameters<ReturnType<typeof rehypeShikiFromHighlighter>>[0];
type HastElement = Extract<HastRoot['children'][number], { type: 'element' }>;

/** Languages of the fenced code blocks (`<pre><code class="language-…">`) under `node`. */
function collectFenceLangs(node: HastRoot | HastElement, langs = new Set<string>()): Set<string> {
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    if (child.tagName === 'code' && Array.isArray(child.properties.className)) {
      for (const name of child.properties.className) {
        const lang = String(name);
        if (lang.startsWith('language-')) langs.add(lang.slice('language-'.length));
      }
    }
    collectFenceLangs(child, langs);
  }
  return langs;
}

/** Shiki on fenced code. A document without fences never loads the highlighter. */
function rehypeLekhaShiki() {
  return async (tree: HastRoot) => {
    const fence_langs = collectFenceLangs(tree);
    if (fence_langs.size === 0) return;
    const highlighter = await getLekhaShikiHighlighter(fence_langs);
    return unified()
      .use(rehypeShikiFromHighlighter, highlighter, {
        themes: LEKHA_SHIKI_DUAL,
        fallbackLanguage: LEKHA_SHIKI_FALLBACK_LANG
      })
      .run(tree);
  };
}

/**
 * Render markdown to HTML (for admin preview or site).
 * When `script` is set, transliterates Devanagari to that script before render.
 * `autoTransliterateContent` (default false) drops `<lipi>` wrappers and transliterates the
 * whole document as one string. Otherwise only each `<lipi>` inner span is transliterated.
 * `<lipi-shloka>` is expanded first either way; `<shloka>` expansion is unchanged.
 * Pass `lipiTransliterator` (e.g. `transliterate_node` from `lipilekhika/node`) on the server for faster batch transliteration.
 * This intentionally avoids Astro-specific server helpers so it can run in browser too.
 *
 * Runs `removeDangerousTagsFromMarkdownSource` on the source unless `skipSourceSanitization: true`
 * (cosmetic pre-pass only). Output HTML is always sanitized with `PREVIEW_HTML_PURIFY` / DOMPurify
 * after markdown → HTML (including `allowDangerousHtml` in the unified pipeline).
 */
export async function renderLekhaMarkdownToHtml(
  markdown: string,
  options: {
    script: script_list_type;
    lipiTransliterator?: typeof transliterate;
    skipSourceSanitization?: boolean;
    /**
     * When true, strip `<lipi>` wrappers and transliterate the whole markdown as one block.
     * When false (default), transliterate each `<lipi>` inner span on its own.
     */
    autoTransliterateContent?: boolean;
  }
) {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const md =
    options.skipSourceSanitization === true
      ? normalized
      : removeDangerousTagsFromMarkdownSource(normalized);
  // lipi-shloka shorthand → nested tags (preview/render only; storage keeps `<lipi-shloka>` as authored)
  const after_lipi_shloka = expandLipiShlokaCompoundTags(md);
  // lipi: per-span extraction, or one whole-document pass when auto-transliterate is on
  const after_lipi = options.autoTransliterateContent
    ? await transliterateWholeMarkdown(
        after_lipi_shloka,
        options.script,
        options.lipiTransliterator
      )
    : await transliterateLipiSpansInMarkdown(
        after_lipi_shloka,
        options.script,
        options.lipiTransliterator
      );
  // shloka plugin
  const with_shloka = expandShlokaSpansInMarkdown(after_lipi);
  // video plugin
  const with_videos = expandCartaStyleVideoEmbedsInMarkdown(with_shloka);
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeLekhaShiki)
    .use(rehypeStringify, { allowDangerousHtml: true })
    .process(with_videos);
  const raw_html = file.toString();
  const after_custom_tags = stripShlokaTagsFromHtml(stripLipiTagsFromHtml(raw_html));
  return sanitizeRenderedHtmlForPreview(after_custom_tags);
}

/**
 * remark-stringify escapes line-leading `---` / `***` / `___` inside paragraphs
 * (e.g. `--- Section`) as `\---`. Undo that when the rest of the line has non-whitespace
 * so save/format does not inject backslashes the author did not type.
 * Bare `\---` lines (intentional thematic-break escapes) are left alone.
 */
export function unescapeRemarkNonThematicBreakMarkers(markdown: string): string {
  return markdown.replace(
    /(^|\n)\\(-{3,}|\*{3,}|_{3,})([^\n]*)/g,
    (full, lead: string, run: string, rest: string) => {
      if (/\S/.test(rest)) return `${lead}${run}${rest}`;
      return full;
    }
  );
}

/**
 * If isolate peeled newlines and glued `---` onto a sentinel, remark may emit `\---<sentinel/>`.
 * Undo that escape before restore so the HR survives as `---`.
 */
export function unescapeThematicBreakGluedToLipiShlokaSentinel(markdown: string): string {
  return markdown.replace(/\\(-{3,}|\*{3,}|_{3,})(<lekha-fmt-lipi-shloka-\d+\s*\/>)/g, '$1$2');
}

/**
 * Normalize markdown (GFM) for consistent storage: list style, fences, line endings.
 * `<lipi-shloka>…</lipi-shloka>` spans are swapped for void HTML sentinels before remark,
 * then restored verbatim (including original adjacent newlines) so verse spacing survives
 * CommonMark HTML-block quirks and remark does not inject a blank line after the block.
 */
export async function formatMarkdownSource(markdown: string): Promise<string> {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const { text: protectedMd, blocks } = isolateLipiShlokaBlocksForRemarkFormat(normalized);
  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkStringify, {
      bullet: '-',
      fences: true,
      rule: '-',
      emphasis: '*',
      strong: '*',
      listItemIndent: 'one',
      incrementListMarker: false
    })
    .process(protectedMd);
  let out = String(file).replace(/\r\n/g, '\n').trimEnd();
  if (blocks.length > 0) {
    out = unescapeThematicBreakGluedToLipiShlokaSentinel(out);
    out = restoreLipiShlokaBlocksAfterRemarkFormat(out, blocks);
  }
  // Restore may reattach EOF trailing newlines peeled from the source; keep storage trim-stable.
  return unescapeRemarkNonThematicBreakMarkers(out).trimEnd();
}

export function normalizeTagsForStorage(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const s = t.trim();
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

export function normalizeLekhaTextFields(input: {
  title: string;
  description: string;
  content: string;
  tags: string[];
  url_slug: string;
}) {
  return {
    url_slug: lekhaUrlSlugify(input.url_slug),
    title: input.title.trim(),
    description: input.description.trim(),
    content: input.content.replace(/\r\n/g, '\n'),
    tags: normalizeTagsForStorage(input.tags)
  };
}

/**
 * Pipeline for DB storage: optional source cleanup, then remark-normalize markdown (no HTML render).
 * XSS is enforced when rendering via `renderLekhaMarkdownToHtml` (DOMPurify on output).
 */
export async function sanitizeAndFormatLekhaMarkdownForStorage(content: string) {
  const stripped = removeDangerousTagsFromMarkdownSource(content.replace(/\r\n/g, '\n'));
  return formatMarkdownSource(stripped);
}
