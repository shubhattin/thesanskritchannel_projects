/**
 * `LanguageSelect.svelte` sets `disabled={loading}` on its select while the translation
 * request runs. Here the translation arrives through the `text-lines` shard, whose rerun the
 * Topcoat runtime sends with `fetch`, so requests to it are tracked and the "Translation"
 * trigger is disabled (the trigger's own `disabled:` styles apply) until they settle.
 * No request is made in the original when "-- Select --" (-1) is chosen, so that is skipped.
 */
const SHARD_PATH = '/_shard/text-lines';
const NONE_LANG_ID = '-1';

let in_flight = 0;

function set_disabled(disabled: boolean) {
  for (const trigger of document.querySelectorAll<HTMLButtonElement>('button[aria-label="Translation"]')) {
    trigger.disabled = disabled;
  }
}

function is_translation_request(input: RequestInfo | URL, init?: RequestInit): boolean {
  try {
    const raw = input instanceof Request ? input.url : String(input);
    if (new URL(raw, location.href).pathname !== SHARD_PATH) return false;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    return String(body?.args?.[2]) !== NONE_LANG_ID;
  } catch {
    return false;
  }
}

export function init_translation_loading() {
  const original = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const promise = original(input, init);
    if (is_translation_request(input, init)) {
      in_flight++;
      set_disabled(true);
      // The runtime streams the response; the shard is replaced once the body is read.
      const settle = () => {
        if (--in_flight === 0) set_disabled(false);
      };
      promise.then(
        (res) => {
          // Re-enable after the body finished (the shard has been updated by then).
          res.clone().arrayBuffer().then(settle, settle);
        },
        settle
      );
    }
    return promise;
  }) as typeof fetch;
}
