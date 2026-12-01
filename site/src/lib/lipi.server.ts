import { transliterate } from 'lipilekhika';
import { preloadNode, transliterate_node } from 'lipilekhika/node';

let native_available: Promise<boolean> | null = null;

/**
 * The Vercel adapter's file tracing does not copy lipilekhika's native `.node`
 * binaries into the function bundle (the binary path is computed at runtime), so
 * the native binding can be missing in production. Probe it once and fall back
 * to the JS/wasm transliterator instead of failing every non-Devanagari request.
 */
const is_native_available = () =>
  (native_available ??= preloadNode().then(
    () => true,
    (error: Error) => {
      console.warn(
        '[lipilekhika] native binding unavailable, falling back to JS transliteration:',
        error?.message
      );
      return false;
    }
  ));

/** Server transliteration: native binding when available, JS/wasm otherwise. */
export const transliterate_server: typeof transliterate_node = async (
  text,
  from,
  to,
  trans_options
) =>
  (await is_native_available())
    ? transliterate_node(text, from, to, trans_options)
    : transliterate(text, from, to, trans_options);
