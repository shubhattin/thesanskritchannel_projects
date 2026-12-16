/**
 * Script preference shared by the island: ids/names from `app/src/state/lang_list`, cookie
 * handling (`site/src/lib/cookies.ts`), font classes (`font_list.ts`) and cached
 * Devanagari → script transliteration (`display-name-cache.ts`).
 */
import {
  SCRIPT_LIST,
  SCRIPT_LIST_IDS,
  get_script_from_id,
  get_script_id,
  type script_list_type
} from '../../app/src/state/lang_list';
import { transliterate_custom } from '../../app/src/tools/converter';

export const SCRIPT_ID_COOKIE = 'site_script_id';
export const LANG_ID_COOKIE = 'site_lang_id';
export const DEFAULT_SCRIPT_ID = 1;
export const BASE_SCRIPT: script_list_type = 'Devanagari';

/** `getFontClass` for the site's scripts (`components/utils/font_list.ts`). */
const FONT_CLASS: Record<string, string> = {
  Devanagari: 'font-devanagari',
  Telugu: 'font-telugu',
  Tamil: 'font-tamil',
  'Tamil-Extended': 'font-tamil-extended',
  Bengali: 'font-bengali',
  Assamese: 'font-bengali',
  Kannada: 'font-kannada',
  Gujarati: 'font-gujarati',
  Malayalam: 'font-malayalam',
  Odia: 'font-odia',
  Sinhala: 'font-sinhala',
  Gurumukhi: 'font-gurmukhi',
  Normal: 'font-normal',
  Romanized: 'font-romanized',
  Brahmi: 'font-brahmi',
  Granth: 'font-grantha',
  Modi: 'font-modi',
  Sharada: 'font-sharada',
  Siddham: 'font-siddham'
};

export const ALL_FONT_CLASSES = [...new Set(Object.values(FONT_CLASS))];

export const font_class = (script: string) => FONT_CLASS[script] ?? 'font-normal';

export function read_cookie(name: string): string | null {
  for (const part of document.cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

/** `Cookies.set(name, value, { sameSite: 'lax', expires: 365 })`. */
export function write_cookie(name: string, value: string) {
  const expires = new Date(Date.now() + 365 * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function parse_id(value: string | null, fallback: number) {
  if (value === null || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
}

/** The viewing script (cookie, Devanagari when unset or unknown). */
export function current_script(): script_list_type {
  const id = parse_id(read_cookie(SCRIPT_ID_COOKIE), DEFAULT_SCRIPT_ID);
  return get_script_from_id(id) ?? BASE_SCRIPT;
}

export function script_id_of(script: string): number | null {
  const index = SCRIPT_LIST.indexOf(script);
  return index === -1 ? null : SCRIPT_LIST_IDS[index]!;
}

export { get_script_id };

const display_cache = new Map<string, string>();
const key_of = (script: string, text: string) => `${script}\0${text}`;

/** Devanagari → `script`, cached across switches; Devanagari returns the input. */
export async function to_script(texts: readonly string[], script: string): Promise<string[]> {
  if (script === BASE_SCRIPT) return [...texts];
  const missing = [...new Set(texts.filter((t) => t && !display_cache.has(key_of(script, t))))];
  if (missing.length > 0) {
    // SAFETY: `script` comes from SCRIPT_LIST (selector values and cookie ids).
    const out = await transliterate_custom(missing, BASE_SCRIPT, script as script_list_type);
    missing.forEach((text, i) => display_cache.set(key_of(script, text), out[i] ?? text));
  }
  return texts.map((t) => (t ? (display_cache.get(key_of(script, t)) ?? t) : t));
}

/** Synchronous read of a finished transliteration. */
export const cached_to_script = (text: string, script: string) =>
  script === BASE_SCRIPT ? text : display_cache.get(key_of(script, text));
