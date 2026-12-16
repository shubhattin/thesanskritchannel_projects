/**
 * Top progress bar for client navigations. Port of `RouteProgress.svelte`: starts when a
 * Topcoat link is followed, eases towards 90%, completes when the URL changes.
 */
let progress = 0;
let generation = 0;
let running = false;
let raf = 0;
let hide_timer = 0;
let fallback_timer = 0;

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function els() {
  const outer = document.getElementById('route-progress');
  return { outer, bar: outer?.firstElementChild as HTMLElement | null };
}

function paint(settling: boolean, opacity: number) {
  const { outer, bar } = els();
  if (!outer || !bar) return;
  outer.style.opacity = String(opacity);
  outer.style.transition = settling ? 'opacity 200ms ease 160ms' : 'opacity 80ms ease';
  bar.style.transform = `scaleX(${progress})`;
  bar.style.transition = settling ? 'transform 180ms ease-out' : 'none';
}

function tick() {
  const cap = 0.9;
  const pace = progress < 0.35 ? 0.07 : 0.02;
  progress = Math.min(cap, progress + Math.max((cap - progress) * pace, 0.0015));
  paint(false, 1);
  raf = progress < cap - 0.001 ? requestAnimationFrame(tick) : 0;
}

function begin() {
  const gen = ++generation;
  clearTimeout(hide_timer);
  cancelAnimationFrame(raf);
  running = true;
  progress = reduced() ? 1 : 0.08;
  paint(false, 1);
  if (!reduced()) raf = requestAnimationFrame(tick);
  clearTimeout(fallback_timer);
  fallback_timer = window.setTimeout(() => finish(gen), 15000);
}

function finish(gen = generation) {
  if (gen !== generation || !running) return;
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    raf = requestAnimationFrame(() => {
      if (gen !== generation) return;
      running = false;
      if (reduced()) {
        progress = 0;
        paint(false, 0);
        return;
      }
      progress = 1;
      paint(true, 0);
      hide_timer = window.setTimeout(() => {
        if (gen !== generation) return;
        progress = 0;
        paint(false, 0);
      }, 420);
    });
  });
}

export function init_progress(on_navigate: () => void) {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const a = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[data-topcoat-link]');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname && url.search === location.search) return;
    begin();
  });
  const done = () => {
    finish();
    on_navigate();
  };
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method].bind(history);
    history[method] = (...args: Parameters<History['pushState']>) => {
      const before = location.href;
      original(...args);
      if (location.href !== before) queueMicrotask(done);
    };
  }
  window.addEventListener('popstate', () => queueMicrotask(done));
}
