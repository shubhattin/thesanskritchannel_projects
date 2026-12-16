/**
 * Light / dark / system theme. Port of `site/src/lib/theme-runtime.ts` and the mode state of
 * `ThemeSwitcher.svelte` (stored in localStorage, applied to `<html>`).
 */
const THEME_STORAGE_KEY = 'tsc-site-theme';
type Mode = 'light' | 'dark' | 'system';

let mql: MediaQueryList | null = null;
const dark_mql = () => (mql ??= window.matchMedia('(prefers-color-scheme: dark)'));
let system_listener: (() => void) | null = null;

function stored_mode(): 'light' | 'dark' | null {
  try {
    const s = localStorage.getItem(THEME_STORAGE_KEY);
    return s === 'light' || s === 'dark' ? s : null;
  } catch {
    return null;
  }
}

function apply_theme(is_dark: boolean) {
  document.documentElement.classList.toggle('dark', is_dark);
  document.documentElement.style.colorScheme = is_dark ? 'dark' : 'light';
  if (document.body) document.body.style.colorScheme = is_dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', is_dark ? '#1a1625' : '#f7f2eb');
}

function sync_system_listener() {
  if (system_listener) dark_mql().removeEventListener('change', system_listener);
  system_listener = null;
  if (stored_mode() !== null) return;
  system_listener = () => {
    if (stored_mode() === null) apply_theme(dark_mql().matches);
  };
  dark_mql().addEventListener('change', system_listener);
}

/** Shows the current mode's icon and highlights its menu entry (every switcher instance). */
export function render_theme_controls(root: ParentNode = document) {
  const mode: Mode = stored_mode() ?? 'system';
  for (const icon of root.querySelectorAll<HTMLElement>('[data-theme-icon]')) {
    const shows = icon.dataset.themeIcon === mode || (mode === 'system' && icon.dataset.themeIcon === 'system');
    icon.hidden = !shows;
  }
  for (const button of root.querySelectorAll<HTMLElement>('[data-theme-set]')) {
    button.dataset.active = String(button.dataset.themeSet === mode);
  }
}

function set_mode(mode: Mode) {
  apply_theme(mode === 'dark' || (mode === 'system' && dark_mql().matches));
  try {
    if (mode === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {}
  sync_system_listener();
  render_theme_controls();
}

const desired_dark = () => stored_mode() === 'dark' || (stored_mode() !== 'light' && dark_mql().matches);

export function init_theme() {
  apply_theme(desired_dark());
  // Client navigation re-applies the server's `<html class="dark">`; keep the stored mode.
  new MutationObserver(() => {
    const is_dark = document.documentElement.classList.contains('dark');
    const want = desired_dark();
    const scheme = want ? 'dark' : 'light';
    if (is_dark !== want || document.documentElement.style.colorScheme !== scheme) apply_theme(want);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
  sync_system_listener();
  render_theme_controls();
  document.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest<HTMLElement>('[data-theme-set]');
    if (!button) return;
    set_mode(button.dataset.themeSet as Mode);
    button.closest<HTMLElement>('[popover]')?.hidePopover();
  });
}
