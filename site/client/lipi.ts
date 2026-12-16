/**
 * In-browser script switching, like the Svelte reader's `transliterate_for_display_client`:
 * text marked `data-lipi="<Devanagari>"` is transliterated into the chosen script and its
 * font class swapped. Modes (`data-lipi-font`):
 *   - `script`: always the script's font (`scriptFontClass`)
 *   - `dev-if-same`: Devanagari font when the output equals the source, else the script's
 *   - `heading`: follows the page heading (`heading_is_devanagari` in TextRoutePage)
 */
import { preloadScriptData } from 'lipilekhika';
import {
  ALL_FONT_CLASSES,
  BASE_SCRIPT,
  LANG_ID_COOKIE,
  SCRIPT_ID_COOKIE,
  current_script,
  font_class,
  script_id_of,
  to_script,
  write_cookie
} from './scripts';

let active_script: string = current_script();
let generation = 0;

export const get_active_script = () => active_script;

function set_font(el: Element, font: string) {
  el.classList.remove(...ALL_FONT_CLASSES);
  if (font) el.classList.add(font);
}

/** Re-renders every `[data-lipi]` under `root` in `script`. */
export async function apply_script(script: string, root: ParentNode = document) {
  const gen = ++generation;
  const nodes = [...root.querySelectorAll<HTMLElement>('[data-lipi]')];
  const sources = nodes.map((el) => el.dataset.lipi ?? '');
  const outputs = await to_script(sources, script);
  if (gen !== generation) return;

  const script_font = font_class(script);
  const heading = document.querySelector<HTMLElement>('h1[data-lipi]');
  const heading_index = heading ? nodes.indexOf(heading) : -1;
  const heading_is_devanagari =
    script === BASE_SCRIPT || (heading_index >= 0 && outputs[heading_index] === sources[heading_index]);

  nodes.forEach((el, i) => {
    const source = sources[i]!;
    const output = outputs[i] ?? source;
    if (el.textContent !== output) el.textContent = output;
    const mode = el.dataset.lipiFont;
    if (mode === 'script') set_font(el, script_font);
    else if (mode === 'dev-if-same') set_font(el, output === source ? 'font-devanagari' : script_font);
    else if (mode === 'heading') set_font(el, heading_is_devanagari ? 'font-devanagari' : script_font);
  });

  for (const line of document.querySelectorAll<HTMLElement>('[data-lipi-devline]')) {
    line.hidden = heading_is_devanagari;
  }
  update_title(script, heading_is_devanagari);
  for (const el of document.querySelectorAll<HTMLElement>('[data-script-name]')) el.textContent = script;
  for (const el of document.querySelectorAll<HTMLElement>('[data-script-title]')) {
    el.title = `${script} ${el.dataset.scriptTitle}`;
  }
}

/** `<title>` of the reader, recomputed for the script (`page_title` in TextRoutePage). */
async function update_title(script: string, _heading_is_devanagari: boolean) {
  const el = document.querySelector<HTMLElement>('[data-lipi-title]');
  if (!el?.dataset.lipiTitle) return;
  const info = JSON.parse(el.dataset.lipiTitle) as {
    heading_dev: string;
    project_dev: string;
    project_name: string;
    is_root: boolean;
  };
  const [heading_script, project_script] = await to_script([info.heading_dev, info.project_dev], script);
  const project_name = info.project_dev ? project_script! : info.project_name;
  const heading = info.is_root ? project_name : heading_script || info.heading_dev || project_name;
  document.title = !info.is_root && project_name && heading !== project_name ? `${heading} | ${project_name}` : heading;
}

/** Called by the script selector (Rust `script_selector`). */
export function set_script(script: string) {
  const id = script_id_of(script);
  if (id === null) return;
  write_cookie(SCRIPT_ID_COOKIE, String(id));
  active_script = script;
  void preloadScriptData(script as never);
  void apply_script(script);
  document.dispatchEvent(new CustomEvent('tsc:script', { detail: script }));
}

/** Called by the translation selector: cookie, then the language's script (if any). */
export function set_lang(lang_id: string, mapped_script: string) {
  write_cookie(LANG_ID_COOKIE, lang_id);
  if (mapped_script && mapped_script !== active_script) set_script(mapped_script);
}

/** After client navigation the server renders in the cookie script; keep state in sync. */
export function sync_from_cookie() {
  const script = current_script();
  if (script !== active_script) {
    active_script = script;
    document.dispatchEvent(new CustomEvent('tsc:script', { detail: script }));
  }
}
