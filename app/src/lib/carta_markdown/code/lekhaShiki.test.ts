import { describe, expect, it } from 'vitest';
import { bundledLanguagesInfo, type DynamicImportLanguageRegistration } from 'shiki';
import { renderLekhaMarkdownToHtml } from '~/lib/carta_markdown/markdown';
import { bundledLanguages, createHighlighter } from './lekhaShikiBundle';
import { HOST_LANGS } from './lekhaShikiHighlighter';
import { LEKHA_SHIKI_LANGS } from './lekhaShikiLangs';

const render = (markdown: string) => renderLekhaMarkdownToHtml(markdown, { script: 'Devanagari' });

const infoOf = (lang: string) => {
  const info = bundledLanguagesInfo.find((i) => i.id === lang || i.aliases?.includes(lang));
  if (!info) throw new Error(`Shiki has no language ${lang}`);
  return info;
};

const grammarsOf = async (load: DynamicImportLanguageRegistration) => (await load()).default;

describe('lekha Shiki bundle', () => {
  it('covers the declared languages and all of their Shiki aliases', () => {
    const expected = LEKHA_SHIKI_LANGS.flatMap((lang) => {
      const info = infoOf(lang);
      return [info.id, ...(info.aliases ?? [])];
    });
    expect(Object.keys(bundledLanguages).toSorted()).toEqual([...new Set(expected)].toSorted());
  });

  it.each(Object.entries(bundledLanguages))(
    'maps %s to the grammar Shiki uses',
    async (name, load) => {
      const [ours, theirs] = await Promise.all([grammarsOf(load), grammarsOf(infoOf(name).import)]);
      expect(ours.at(-1)?.name).toBe(theirs.at(-1)?.name);
    }
  );

  it('lists every language that needs others loaded to highlight nested code', async () => {
    const supported = new Set<string>(Object.keys(bundledLanguages));
    const hosts: string[] = [];
    for (const [name, load] of Object.entries(bundledLanguages)) {
      const nested = (await grammarsOf(load)).flatMap((grammar) => grammar.embeddedLangsLazy ?? []);
      if (nested.some((lang) => supported.has(lang))) hosts.push(name);
    }
    expect([...HOST_LANGS].toSorted()).toEqual(hosts.toSorted());
  });

  it('compiles every grammar with the JavaScript regex engine', async () => {
    const highlighter = await createHighlighter({
      themes: ['github-light', 'github-dark'],
      langs: [...LEKHA_SHIKI_LANGS]
    });
    for (const lang of LEKHA_SHIKI_LANGS) {
      expect(highlighter.codeToHtml('x = "1"', { lang, theme: 'github-light' })).toContain('shiki');
    }
  });
});

describe('fenced code in renderLekhaMarkdownToHtml', () => {
  it('highlights a supported language with both themes', async () => {
    const html = await render('```ts\nconst answer: number = 42;\n```');
    expect(html).toContain('class="shiki shiki-themes github-light github-dark"');
    expect(html).toContain('--shiki-dark:');
  });

  it('highlights code nested in a markdown fence', async () => {
    const html = await render('````md\n```js\nconst a = 1;\n```\n````');
    expect(html).toMatch(/<span[^>]*>const<\/span>/);
  });

  it.each(['emacs-lisp', 'no-such-lang', 'constructor'])(
    'falls back to markdown for the unsupported language %s',
    async (lang) => {
      const html = await render(`\`\`\`${lang}\n# Heading\n\`\`\``);
      expect(html).toBe(await render('```markdown\n# Heading\n```'));
    }
  );

  it('keeps plain text and unlabelled fences readable', async () => {
    expect(await render('```text\nplain words\n```')).toContain('plain words');
    expect(await render('```\nplain words\n```')).toBe('<pre><code>plain words\n</code></pre>');
  });
});
