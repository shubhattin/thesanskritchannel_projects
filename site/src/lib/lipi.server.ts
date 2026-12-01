import { preloadWasm, transliterate_wasm } from 'lipilekhika';
import { preloadNode, transliterate_node } from 'lipilekhika/node';

/*
 * TODO(lipilekhika): drop this workaround once lipilekhika ships a traceable native binary.
 *
 * Why: since lipilekhika 1.0.14 (commit bee99ff, #188) the path to `dist/native/*.node` is
 * computed lazily at runtime, so `@vercel/nft` (used by `@sveltejs/adapter-vercel`) can't
 * trace it and the binary is left out of the Vercel function bundle. `transliterate_node`
 * then throws "Missing native Lipilekhika binary" in production (1.0.13 traced fine).
 * Fix in progress upstream: branch `fix/js-traceable-native-binary` in shubhattin/lipilekhika
 * (static per-format binary path + an nft check in `scripts/package_check.mjs`).
 *
 * When the fixed version is released:
 *   1. Bump `lipilekhika` in `site/` and `app/` (both use the same version).
 *   2. `bun run build` in `site/` and confirm the binary is bundled:
 *      `find .vercel/output/functions -name 'index.linux-x64-gnu.node'` must find it.
 *   3. Deploy and check the Vercel logs: the "native binding unavailable" warning below
 *      must no longer appear on non-Devanagari requests.
 *   4. Then either keep this file as a safety net, or replace the probe + WASM fallback
 *      with lipilekhika's built-in opt-in fallback (if the release adds it) and use
 *      `transliterate_node` directly.
 */

let native_available: Promise<boolean> | null = null;

/**
 * Probe the native binding once. If it can't load (see the TODO above), warm up the
 * WASM engine instead so non-Devanagari requests keep working.
 *
 * Server only: the browser keeps lazy-loading the WASM build via `@app/tools/converter`.
 */
const is_native_available = () =>
  (native_available ??= preloadNode().then(
    () => true,
    (error: Error) => {
      console.warn(
        '[lipilekhika] native binding unavailable, falling back to WASM transliteration:',
        error?.message
      );
      // the WASM binary is inlined in lipilekhika's JS chunks, so it is always bundled
      return preloadWasm().then(() => false);
    }
  ));

/** Server transliteration: native binding when available, WASM otherwise. */
export const transliterate_server: typeof transliterate_node = async (
  text,
  from,
  to,
  trans_options
) =>
  (await is_native_available())
    ? transliterate_node(text, from, to, trans_options)
    : transliterate_wasm(text, from, to, trans_options);
