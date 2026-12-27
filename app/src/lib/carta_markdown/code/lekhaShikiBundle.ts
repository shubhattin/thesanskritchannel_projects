/**
 * Fine-grained Shiki bundle for lekha (editor + SSR): only `LEKHA_SHIKI_LANGS` and the dual theme.
 *
 * `import … from 'shiki'` pulls the full bundle (every language and theme plus the Oniguruma WASM)
 * into each build. Grammars here are lazy chunks and the regex engine is plain JavaScript.
 *
 * The export names match the parts of `shiki` that `carta-md` uses: `app/vite.config.ts` resolves
 * carta-md's own `shiki` import to this module, so the editor stays on the same bundle.
 */
import { createBundledHighlighter, type DynamicImportLanguageRegistration } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import type { LEKHA_SHIKI_LANGS } from './lekhaShikiLangs';

type LekhaShikiLang = (typeof LEKHA_SHIKI_LANGS)[number];

const docker = () => import('shiki/langs/docker.mjs');
const shellscript = () => import('shiki/langs/shellscript.mjs');

const LANG_LOADERS = {
  astro: () => import('shiki/langs/astro.mjs'),
  bash: shellscript,
  bat: () => import('shiki/langs/bat.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  dockerfile: docker,
  go: () => import('shiki/langs/go.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  lua: () => import('shiki/langs/lua.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  mdx: () => import('shiki/langs/mdx.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  shellsession: () => import('shiki/langs/shellsession.mjs'),
  shellscript,
  sql: () => import('shiki/langs/sql.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  zig: () => import('shiki/langs/zig.mjs')
} satisfies Record<LekhaShikiLang, DynamicImportLanguageRegistration>;

/** Shiki's own aliases for the languages above (kept in sync by `lekhaShiki.test.ts`). */
const LANG_ALIASES = {
  batch: LANG_LOADERS.bat,
  'c++': LANG_LOADERS.cpp,
  'c#': LANG_LOADERS.csharp,
  cs: LANG_LOADERS.csharp,
  docker,
  gql: LANG_LOADERS.graphql,
  properties: LANG_LOADERS.ini,
  js: LANG_LOADERS.javascript,
  cjs: LANG_LOADERS.javascript,
  mjs: LANG_LOADERS.javascript,
  kt: LANG_LOADERS.kotlin,
  kts: LANG_LOADERS.kotlin,
  md: LANG_LOADERS.markdown,
  ps: LANG_LOADERS.powershell,
  ps1: LANG_LOADERS.powershell,
  py: LANG_LOADERS.python,
  rb: LANG_LOADERS.ruby,
  rs: LANG_LOADERS.rust,
  console: LANG_LOADERS.shellsession,
  sh: shellscript,
  shell: shellscript,
  zsh: shellscript,
  ts: LANG_LOADERS.typescript,
  cts: LANG_LOADERS.typescript,
  mts: LANG_LOADERS.typescript,
  yml: LANG_LOADERS.yaml
};

export const bundledLanguages = { ...LANG_LOADERS, ...LANG_ALIASES };

export type LekhaBundledLang = keyof typeof bundledLanguages;

export const bundledThemes = {
  'github-light': () => import('shiki/themes/github-light.mjs'),
  'github-dark': () => import('shiki/themes/github-dark.mjs')
};

export const createHighlighter = createBundledHighlighter({
  langs: bundledLanguages,
  themes: bundledThemes,
  // `forgiving`: a pattern the JS engine cannot compile is skipped instead of failing the render.
  engine: () => createJavaScriptRegexEngine({ forgiving: true })
});
