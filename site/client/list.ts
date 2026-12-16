/**
 * Searchable lists, ported from `TextsBrowser.svelte`, `LekhaListBrowser.svelte` and
 * `TextSiblingJumpDialog.svelte`. The server renders every item (first page visible); this
 * engine filters, ranks, sorts and pages them in the browser with the Svelte site's own
 * search code (`app/src/utils/search`), and drives lipilekhika transliteration typing.
 *
 * Markup contract (`[data-list]` root): `[data-list-data]` JSON, `[data-list-search]` input
 * (`data-typing-switch` = the Topcoat switch id), `[data-list-items]` with
 * `[data-list-item="<id>"]` children, `[data-list-summary]`, `[data-list-empty]`,
 * `[data-list-pagination]`.
 */
import {
  clearTypingContextOnKeyDown,
  createTypingContext,
  handleTypingBeforeInputEvent
} from 'lipilekhika/typing';
import {
  filter_projects_by_search,
  matches_script_search,
  tokenize_search_query
} from '../../app/src/utils/search/project_list_search';
import {
  create_project_name_dev_normal_cache,
  ensure_text_normal
} from '../../app/src/utils/search/project_name_dev_normal_cache';
import { normal_source_for_query_word } from '../../app/src/utils/search/query_word_script';
import { scrollPaginationListToStart } from '../../app/src/lib/pagination-scroll';
import type { script_list_type } from '../../app/src/state/lang_list';
import { filter_lekhas_by_search } from './lekha_list_search';
import { get_active_script } from './lipi';
import { ALL_FONT_CLASSES, BASE_SCRIPT, font_class, to_script } from './scripts';

type TextItem = { id: number; name: string; name_dev: string; description: string | null };
type PostItem = {
  id: number;
  title: string;
  description: string | null;
  title_transliterated: string | null;
  description_transliterated: string | null;
  auto_transliterate_title: boolean;
  auto_transliterate_description: boolean;
  tags: string[];
  published_at: string | null;
};
type JumpItem = { position: number; name_dev: string };

const TYPING_OPTIONS = { includeInherentVowel: false };
const name_normals = create_project_name_dev_normal_cache();

/** bits-ui `getPageItems` (siblingCount 1); `null` is an ellipsis. */
function page_items(total_pages: number, current: number): (number | null)[] {
  const slots = 7;
  if (total_pages <= slots) return Array.from({ length: total_pages }, (_, i) => i + 1);
  const left = Math.max(current - 1, 1);
  const right = Math.min(current + 1, total_pages);
  const show_left = left > 3;
  const show_right = right < total_pages - 2;
  if (!show_left && show_right) return [1, 2, 3, 4, 5, null, total_pages];
  if (show_left && !show_right) {
    return [1, null, ...Array.from({ length: 5 }, (_, i) => total_pages - 4 + i)];
  }
  return [1, null, left, current, right, null, total_pages].filter((v, i, a) => !(v !== null && a.indexOf(v) !== i));
}

const published_time = (value: string | null) => {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
};

class ListEngine {
  readonly kind: string;
  readonly signature: string;
  readonly aborter = new AbortController();
  private items: unknown[];
  private readonly els = new Map<string, HTMLElement>();
  private readonly search: HTMLInputElement | null;
  private query = '';
  private page = 1;
  private sort = 'newest';
  private tags: string[] = [];
  private normals_for = '';
  private query_normals: readonly (string | undefined)[] = [];
  private normals_gen = 0;
  private ctx: ReturnType<typeof createTypingContext>;

  constructor(readonly root: HTMLElement, data_text: string) {
    this.kind = root.dataset.list ?? '';
    this.signature = `${this.kind}:${data_text}`;
    this.items = JSON.parse(data_text) as unknown[];
    for (const el of root.querySelectorAll<HTMLElement>('[data-list-item]')) this.els.set(el.dataset.listItem!, el);
    this.search = root.querySelector<HTMLInputElement>('[data-list-search]');
    this.ctx = createTypingContext(get_active_script() as script_list_type, TYPING_OPTIONS);
    this.bind();
    void this.warm();
  }

  private get page_size() {
    return Number(this.root.dataset.pageSize ?? 0) || Infinity;
  }

  private typing_switch() {
    const id = this.search?.dataset.typingSwitch;
    return id ? document.getElementById(id) : null;
  }

  private bind() {
    const signal = this.aborter.signal;
    const input = this.search;
    if (input) {
      input.value = '';
      input.addEventListener('input', () => this.set_query(input.value), { signal });
      input.addEventListener(
        'beforeinput',
        (e) => {
          const enabled = this.typing_switch()?.getAttribute('aria-checked') === 'true';
          void handleTypingBeforeInputEvent(
            this.ctx,
            e,
            (value) => {
              input.value = value;
              this.set_query(value);
            },
            enabled
          );
        },
        { signal }
      );
      input.addEventListener('blur', () => this.ctx.clearContext(), { signal });
      input.addEventListener(
        'keydown',
        (e) => {
          if (e.altKey && ['x', 'c'].includes(e.key.toLowerCase())) {
            e.preventDefault();
            this.typing_switch()?.click();
            return;
          }
          clearTypingContextOnKeyDown(e, this.ctx);
        },
        { signal }
      );
    }
    document.addEventListener(
      'tsc:script',
      () => {
        this.ctx = createTypingContext(get_active_script() as script_list_type, TYPING_OPTIONS);
        void this.on_script_change();
      },
      { signal }
    );
    this.root.addEventListener(
      'click',
      (e) => {
        const target = e.target as Element;
        const prev = target.closest('[data-page-prev]');
        const next = target.closest('[data-page-next]');
        const num = target.closest<HTMLElement>('[data-page]');
        if (prev) this.change_page(this.page - 1);
        else if (next) this.change_page(this.page + 1);
        else if (num?.dataset.page) this.change_page(Number(num.dataset.page));
      },
      { signal }
    );
    if (this.kind === 'jump') {
      this.root.closest('dialog')?.addEventListener(
        'tsc:dialog-open',
        () => {
          if (input) input.value = '';
          this.set_query('');
        },
        { signal }
      );
    }
    if (this.kind === 'lekha') this.bind_lekha();
  }

  /** Normal forms of every name (search), then the first render. */
  private async warm() {
    const texts =
      this.kind === 'lekha'
        ? (this.items as PostItem[]).flatMap((p) => {
            const out = [p.title, ...p.tags];
            if (p.description?.trim()) out.push(p.description);
            return out;
          })
        : (this.items as (TextItem | JumpItem)[]).map((i) => i.name_dev);
    await name_normals.ensure_all(texts);
    this.render();
  }

  private set_query(value: string) {
    this.query = value;
    this.page = 1;
    void this.refresh_normals();
    this.render();
  }

  /** `use_script_query`: Normal forms of Brahmic query words, async. */
  private async refresh_normals() {
    const words = tokenize_search_query(this.query);
    const selected = get_active_script() as script_list_type;
    const sources = words.map((word) => normal_source_for_query_word(word, selected));
    const key = words.join('\0');
    const gen = ++this.normals_gen;
    if (sources.every((s) => s === null)) {
      this.normals_for = key;
      this.query_normals = [];
      return;
    }
    const normals = await Promise.all(
      words.map((word, i) => (sources[i] ? ensure_text_normal(sources[i]!, word) : Promise.resolve(undefined)))
    );
    if (gen !== this.normals_gen) return;
    this.normals_for = key;
    this.query_normals = normals;
    this.render();
  }

  private normals_for_text(text: string) {
    return tokenize_search_query(text).join('\0') === this.normals_for ? this.query_normals : undefined;
  }

  /** The text currently shown for an item's `[data-lipi]` / lekha field. */
  private shown(id: string, selector: string) {
    return this.els.get(id)?.querySelector<HTMLElement>(selector)?.textContent?.trim() ?? '';
  }

  private change_page(next: number) {
    const total_pages = Math.max(1, Math.ceil(this.filtered().length / this.page_size));
    const page = Math.min(Math.max(next, 1), total_pages);
    if (page === this.page) return;
    this.page = page;
    this.render();
    scrollPaginationListToStart(this.root.querySelector<HTMLElement>('[data-list-items]'));
  }

  private filtered(): string[] {
    if (this.kind === 'texts') {
      const projects = this.items as TextItem[];
      const out = filter_projects_by_search(projects, this.query, (nd) => name_normals.get(nd), {
        query_normals: this.normals_for_text(this.query),
        get_name_dev_display: (nd) => {
          const project = projects.find((p) => p.name_dev === nd);
          const shown = project ? this.shown(String(project.id), '[data-lipi]') : '';
          return shown && shown !== nd ? shown : undefined;
        }
      });
      return out.map((p) => String(p.id));
    }
    if (this.kind === 'jump') {
      const words = tokenize_search_query(this.query);
      const items = this.items as JumpItem[];
      if (words.length === 0) return items.map((i) => String(i.position));
      const normals = this.normals_for_text(this.query);
      return items
        .filter((item) => {
          const display = this.shown(String(item.position), '[data-lipi]');
          const fields = [item.name_dev, name_normals.get(item.name_dev), display];
          return matches_script_search({ words, normals }, { direct: fields, fuzzy: fields });
        })
        .map((i) => String(i.position));
    }
    // lekha
    const posts = (this.items as PostItem[]).map((post) => {
      const title_shown = this.shown(String(post.id), '[data-lekha-field="title"]') || post.title;
      const description_shown = this.shown(String(post.id), '[data-lekha-field="description"]');
      return {
        ...post,
        title_transliterated: title_shown === post.title ? null : title_shown,
        description_transliterated:
          description_shown && description_shown !== post.description ? description_shown : null
      };
    });
    let list = filter_lekhas_by_search(posts, this.query, (text) => name_normals.get(text), {
      normals: this.normals_for_text(this.query)
    });
    if (this.tags.length > 0) {
      const keys = new Set(this.tags.map((t) => t.toLowerCase()));
      list = list.filter((post) => post.tags.some((tag) => keys.has(tag.trim().toLowerCase())));
    }
    if (!this.query.trim()) {
      list.sort((a, b) => {
        const ta = published_time(a.published_at);
        const tb = published_time(b.published_at);
        return this.sort === 'newest' ? tb - ta : ta - tb;
      });
    }
    return list.map((p) => String(p.id));
  }

  render() {
    const ids = this.filtered();
    const total = ids.length;
    const size = this.page_size;
    const total_pages = Math.max(1, Math.ceil(total / size));
    if (this.page > total_pages) this.page = total_pages;
    const page = this.page;
    const start = size === Infinity ? 0 : (page - 1) * size;
    const visible = new Set(size === Infinity ? ids : ids.slice(start, start + size));

    const container = this.root.querySelector<HTMLElement>('[data-list-items]');
    if (container) {
      for (const id of ids) {
        const el = this.els.get(id);
        if (el) container.appendChild(el);
      }
      for (const [id, el] of this.els) {
        if (!visible.has(id)) container.appendChild(el);
        el.hidden = !visible.has(id);
      }
      container.hidden = visible.size === 0;
    }

    const summary = this.root.querySelector<HTMLElement>('[data-list-summary]');
    if (summary) {
      const noun = this.root.dataset.noun ?? 'item';
      const end = Math.min(page * size, total);
      summary.hidden = total === 0;
      summary.textContent =
        `Showing ${total === 0 ? 0 : start + 1}–${end} of ${total} ${noun}${total === 1 ? '' : 's'}` +
        (total_pages > 1 ? ` · Page ${page} of ${total_pages}` : '');
    }

    const empty = this.root.querySelector<HTMLElement>('[data-list-empty]');
    if (empty) empty.hidden = total > 0;
    const query_el = this.root.querySelector<HTMLElement>('[data-list-query]');
    if (query_el) query_el.textContent = this.query;

    this.render_pagination(total, total_pages, page);
    if (this.kind === 'lekha') this.render_lekha_tags();
  }

  private render_pagination(total: number, total_pages: number, page: number) {
    const nav = this.root.querySelector<HTMLElement>('[data-list-pagination]');
    if (!nav) return;
    nav.hidden = total_pages <= 1 || total === 0;
    const list = nav.querySelector('ul');
    const page_tpl = nav.querySelector<HTMLTemplateElement>('[data-page-template]');
    const ellipsis_tpl = nav.querySelector<HTMLTemplateElement>('[data-ellipsis-template]');
    if (!list || !page_tpl || !ellipsis_tpl) return;
    const prev_li = list.querySelector('[data-page-prev]')?.closest('li');
    const next_li = list.querySelector('[data-page-next]')?.closest('li');
    for (const li of [...list.children]) if (li !== prev_li && li !== next_li) li.remove();
    for (const item of page_items(total_pages, page)) {
      const node = (item === null ? ellipsis_tpl : page_tpl).content.firstElementChild!.cloneNode(true) as HTMLElement;
      if (item !== null) {
        const button = node.querySelector<HTMLElement>('[data-page]')!;
        const active = item === page;
        button.dataset.page = String(item);
        button.dataset.active = String(active);
        button.className = (active ? nav.dataset.classActive : nav.dataset.classIdle) ?? button.className;
        if (active) button.setAttribute('aria-current', 'page');
        button.textContent = String(item);
      }
      list.insertBefore(node, next_li ?? null);
    }
    const prev = list.querySelector<HTMLButtonElement>('[data-page-prev]');
    const next = list.querySelector<HTMLButtonElement>('[data-page-next]');
    if (prev) prev.disabled = page <= 1;
    if (next) next.disabled = page >= total_pages;
  }

  // ---------- lekha: titles in the viewing script, tags, sort ----------

  private async on_script_change() {
    if (this.kind === 'lekha') {
      const script = get_active_script();
      const posts = this.items as PostItem[];
      const jobs = posts.flatMap((p) => {
        const out: string[] = [];
        if (p.auto_transliterate_title && p.title) out.push(p.title);
        if (p.auto_transliterate_description && p.description) out.push(p.description);
        return out;
      });
      const outputs = await to_script(jobs, script);
      const map = new Map(jobs.map((j, i) => [j, outputs[i] ?? j]));
      const script_font = font_class(script);
      for (const post of posts) {
        const el = this.els.get(String(post.id));
        if (!el) continue;
        const fields: [string, string | null, boolean][] = [
          ['title', post.title, post.auto_transliterate_title],
          ['description', post.description, post.auto_transliterate_description]
        ];
        for (const [field, source, auto] of fields) {
          const node = el.querySelector<HTMLElement>(`[data-lekha-field="${field}"]`);
          if (!node || !source) continue;
          const shown = script === BASE_SCRIPT || !auto ? source : (map.get(source) ?? source);
          node.textContent = shown;
          node.classList.remove(...ALL_FONT_CLASSES);
          if (shown !== source) node.classList.add(script_font);
        }
      }
    }
    void this.refresh_normals();
    this.render();
  }

  private toggle_tag(tag: string, checked?: boolean) {
    const key = tag.toLowerCase();
    const has = this.tags.some((t) => t.toLowerCase() === key);
    const want = checked ?? !has;
    if (want && !has) this.tags = [...this.tags, tag];
    if (!want && has) this.tags = this.tags.filter((t) => t.toLowerCase() !== key);
    this.page = 1;
    this.render();
  }

  private bind_lekha() {
    const signal = this.aborter.signal;
    this.root.addEventListener(
      'click',
      (e) => {
        const target = e.target as Element;
        const card_tag = target.closest<HTMLElement>('[data-card-tag]');
        if (card_tag) {
          e.preventDefault();
          e.stopPropagation();
          this.toggle_tag(card_tag.dataset.cardTag!);
          return;
        }
        const check = target.closest<HTMLElement>('[data-tag-row]');
        if (check) {
          e.preventDefault();
          const tag = check.dataset.tagRow!;
          this.toggle_tag(tag, !this.tags.some((t) => t.toLowerCase() === tag.toLowerCase()));
          return;
        }
        if (target.closest('[data-tag-clear]')) {
          this.tags = [];
          this.page = 1;
          this.render();
          return;
        }
        const active = target.closest<HTMLElement>('[data-active-tag]');
        if (active) this.toggle_tag(active.dataset.activeTag!, false);
      },
      { signal, capture: true }
    );
    const query = this.root.querySelector<HTMLInputElement>('[data-tag-query]');
    query?.addEventListener('input', () => this.render_lekha_tags(), { signal });
    query?.addEventListener('keydown', (e) => e.stopPropagation(), { signal });
    const popover = query?.closest<HTMLElement>('[popover]');
    popover?.addEventListener(
      'toggle',
      (e) => {
        if ((e as ToggleEvent).newState === 'closed' && query) {
          query.value = '';
          this.render_lekha_tags();
        }
      },
      { signal }
    );
    const sort = this.root.querySelector<HTMLElement>('[data-list-sort]');
    if (sort) {
      const observer = new MutationObserver(() => {
        const value = sort.dataset.value === 'oldest' ? 'oldest' : 'newest';
        if (value === this.sort) return;
        this.sort = value;
        this.page = 1;
        this.render();
      });
      observer.observe(sort, { attributes: true, attributeFilter: ['data-value'] });
      signal.addEventListener('abort', () => observer.disconnect());
    }
  }

  private render_lekha_tags() {
    const keys = new Set(this.tags.map((t) => t.toLowerCase()));
    const n = this.tags.length;
    const label = this.root.querySelector<HTMLElement>('[data-tag-trigger-label]');
    if (label) label.textContent = n === 0 ? 'All tags' : n === 1 ? this.tags[0]! : `${n} tags selected`;
    for (const clear of this.root.querySelectorAll<HTMLElement>('[data-tag-clear]')) clear.hidden = n === 0;
    const clear_wrap = this.root.querySelector<HTMLElement>('[data-tag-clear-wrap]');
    if (clear_wrap) clear_wrap.hidden = n === 0;

    const q = this.root.querySelector<HTMLInputElement>('[data-tag-query]')?.value.trim().toLowerCase() ?? '';
    let shown_rows = 0;
    for (const row of this.root.querySelectorAll<HTMLElement>('[data-tag-row]')) {
      const tag = row.dataset.tagRow!;
      const match = !q || tag.toLowerCase().includes(q);
      row.hidden = !match;
      if (match) shown_rows++;
      const checked = keys.has(tag.toLowerCase());
      const box = row.querySelector<HTMLElement>('[data-tag-check]');
      if (box) {
        box.dataset.state = checked ? 'checked' : 'unchecked';
        box.setAttribute('aria-checked', String(checked));
        const icon = box.querySelector<HTMLElement>('[data-check-icon]');
        if (icon) icon.hidden = !checked;
      }
    }
    const none = this.root.querySelector<HTMLElement>('[data-tag-none]');
    if (none) none.hidden = shown_rows > 0;

    const badge_default = this.root.dataset.badgeDefault ?? '';
    const badge_secondary = this.root.dataset.badgeSecondary ?? '';
    for (const button of this.root.querySelectorAll<HTMLElement>('[data-card-tag]')) {
      const tag = button.dataset.cardTag!;
      const on = keys.has(tag.toLowerCase());
      button.title = on ? `Remove tag “${tag}” from filter` : `Add tag “${tag}” to filter`;
      const badge = button.querySelector<HTMLElement>('[data-slot="badge"]');
      if (badge) badge.className = on ? badge_default : badge_secondary;
    }

    const active = this.root.querySelector<HTMLElement>('[data-active-tags]');
    const tpl = active?.querySelector<HTMLTemplateElement>('[data-active-tag-template]');
    if (active && tpl) {
      active.hidden = n === 0;
      for (const old of active.querySelectorAll('[data-active-tag]')) old.remove();
      for (const tag of this.tags) {
        const node = tpl.content.firstElementChild!.cloneNode(true) as HTMLElement;
        node.dataset.activeTag = tag;
        node.title = `Remove tag “${tag}”`;
        node.querySelector<HTMLElement>('[data-tag-text]')!.textContent = tag;
        active.appendChild(node);
      }
    }
  }
}

const engines = new Map<HTMLElement, ListEngine>();

/** (Re)creates engines for `[data-list]` roots; recreates one whose data changed. */
export function scan_lists() {
  for (const [root, engine] of engines) {
    if (!root.isConnected) {
      engine.aborter.abort();
      engines.delete(root);
    }
  }
  for (const root of document.querySelectorAll<HTMLElement>('[data-list]')) {
    const data = root.querySelector('[data-list-data]')?.textContent ?? '[]';
    const existing = engines.get(root);
    if (existing && existing.signature === `${root.dataset.list}:${data}`) continue;
    existing?.aborter.abort();
    engines.set(root, new ListEngine(root, data));
  }
}

/** `InputGroup.Addon` focuses its input when clicked outside a button. */
export function init_input_groups() {
  document.addEventListener('click', (e) => {
    const target = e.target as Element;
    const addon = target.closest('[data-slot="input-group-addon"]');
    if (!addon || target.closest('button, label')) return;
    addon.parentElement?.querySelector('input')?.focus();
  });
}
