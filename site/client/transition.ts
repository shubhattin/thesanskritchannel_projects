/**
 * Same-document page transition, as in the Svelte site's `+layout.svelte` (`onNavigate` +
 * `document.startViewTransition`, browser-default crossfade, no custom CSS or reduced-motion
 * special case). Topcoat has no navigation hook, so the transition is started when a link is
 * followed (or on back/forward) and its update callback waits until the runtime has swapped
 * the page: it changes the history URL, then morphs the document synchronously.
 */
const SAFETY_TIMEOUT = 10000;

let pending: (() => void) | null = null;

function start(settle: (done: () => void) => void) {
  const start_view_transition = document.startViewTransition?.bind(document);
  if (!start_view_transition || pending) return;
  start_view_transition(
    () =>
      new Promise<void>((resolve) => {
        const timeout = window.setTimeout(done, SAFETY_TIMEOUT);
        function done() {
          clearTimeout(timeout);
          if (pending === done) pending = null;
          resolve();
        }
        pending = done;
        settle(done);
      })
  );
}

export function init_transition() {
  document.addEventListener(
    'click',
    (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const a = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[data-topcoat-link]');
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      start(() => {});
    },
    true
  );

  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method].bind(history);
    history[method] = (...args: Parameters<History['pushState']>) => {
      const before = location.href;
      original(...args);
      // The runtime morphs the document synchronously after changing the URL.
      if (location.href !== before && pending) pending();
    };
  }

  window.addEventListener('popstate', () => {
    // Back/forward: the URL is already new, so wait for the runtime to morph the page.
    start((done) => {
      const observer = new MutationObserver((records) => {
        if (records.every((r) => (r.target as Element).closest?.('#route-progress'))) return;
        observer.disconnect();
        done();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
  });
}
