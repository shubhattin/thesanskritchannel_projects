import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import ViteYaml from '@modyfi/vite-plugin-yaml';

const appDir = path.dirname(fileURLToPath(import.meta.url));
/** carta-md does not export this module; alias is used for custom toolbar ordering. */
const cartaMdDefaultIconsFile = path.join(appDir, 'node_modules/carta-md/dist/internal/icons.js');

/** Fine-grained Shiki bundle (only the lekha languages), shaped like the `shiki` exports carta-md uses. */
const lekhaShikiBundleFile = path.join(appDir, 'src/lib/carta_markdown/code/lekhaShikiBundle.ts');

/**
 * carta-md imports all of `shiki` (every language, theme and the Oniguruma WASM). Point that one
 * import at the lekha bundle, the same one `renderLekhaMarkdownToHtml` uses.
 */
const cartaMdShikiBundle = (): Plugin => ({
  name: 'carta-md-shiki-bundle',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === 'shiki' && importer?.includes('/carta-md/')) return lekhaShikiBundleFile;
  }
});

export default defineConfig({
  resolve: {
    alias: {
      'carta-md-default-icons': cartaMdDefaultIconsFile
    }
  },
  plugins: [cartaMdShikiBundle(), tailwindcss(), sveltekit(), ViteYaml()],
  server: {
    fs: {
      allow: ['../data', './static/img']
    }
  },
  ssr: {
    // Bundled so they are tree-shaken: loaded from node_modules, their entry points pull in
    // hundreds of files on every cold start.
    noExternal: ['effect', 'drizzle-orm', 'drizzle-zod']
  },
  worker: {
    format: 'es'
  }
});
