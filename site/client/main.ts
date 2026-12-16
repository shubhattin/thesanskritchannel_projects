/**
 * Browser island for the Topcoat site (loaded on every page). Topcoat signals and shards
 * handle the UI state; this adds what needs browser JS the runtime does not express:
 * lipilekhika (script switching, transliteration typing), the search list engines, popover
 * placement / listbox keyboard, modal dialogs, theme, code-copy and the progress bar.
 */
import { init_dialogs } from './dialog';
import { init_floating } from './floating';
import { apply_script, get_active_script, set_lang, set_script, sync_from_cookie } from './lipi';
import { init_input_groups, scan_lists } from './list';
import { scan_code_blocks } from './code_copy';
import { init_posthog } from './posthog';
import { init_nav_menu } from './nav_menu';
import { init_progress } from './progress';
import { init_theme, render_theme_controls } from './theme';
import { init_transition } from './transition';
import { init_translation_loading } from './translation_loading';

declare global {
  interface Window {
    tscSite?: { setScript: (script: string) => void; setLang: (lang: string, script: string) => void };
  }
}

window.tscSite = { setScript: set_script, setLang: set_lang };

let scan_queued = false;
function scan() {
  if (scan_queued) return;
  scan_queued = true;
  queueMicrotask(() => {
    scan_queued = false;
    scan_lists();
    scan_code_blocks();
    render_theme_controls();
  });
}

function start() {
  init_theme();
  init_floating();
  init_nav_menu();
  init_transition();
  init_translation_loading();
  init_dialogs();
  init_input_groups();
  init_progress(() => {
    sync_from_cookie();
    scan();
  });
  scan();
  // Client navigations, shard renders and page reruns replace markup: re-scan.
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  void init_posthog();
  // Pages restored from the back/forward cache may show an older script.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      sync_from_cookie();
      void apply_script(get_active_script());
    }
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
else start();
