/**
 * Behaviour bits-ui gave the Svelte site's Select / Popover that the Popover API lacks:
 * placement next to the trigger with flipping (floating-ui style, `sideOffset` 4), the
 * anchor width / available height CSS variables, `data-state` on trigger and panel, body
 * scroll lock for selects, listbox keyboard navigation with a highlighted option, and
 * focusing `[data-autofocus]` targets.
 */
const SIDE_OFFSET = 4;
const COLLISION_PADDING = 8;

function invoker_of(panel: HTMLElement): HTMLElement | null {
  const triggers = document.querySelectorAll<HTMLElement>(`[popovertarget="${CSS.escape(panel.id)}"]`);
  for (const t of triggers) if (t.offsetParent !== null || t.getClientRects().length > 0) return t;
  return triggers[0] ?? null;
}

function place(panel: HTMLElement) {
  const trigger = invoker_of(panel);
  if (!trigger) return;
  const anchor = trigger.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  panel.style.setProperty('--anchor-width', `${anchor.width}px`);

  const below = vh - anchor.bottom - SIDE_OFFSET - COLLISION_PADDING;
  const above = anchor.top - SIDE_OFFSET - COLLISION_PADDING;
  panel.style.setProperty('--available-height', `${Math.max(below, 0)}px`);
  const height = panel.offsetHeight;
  const flip = height > below && above > below;
  const side = flip ? 'top' : 'bottom';
  panel.style.setProperty('--available-height', `${Math.max(flip ? above : below, 0)}px`);
  const panel_height = Math.min(panel.offsetHeight, Math.max(flip ? above : below, 0));

  const width = panel.offsetWidth;
  const align = panel.dataset.align ?? 'center';
  let left =
    align === 'start' ? anchor.left : align === 'end' ? anchor.right - width : anchor.left + anchor.width / 2 - width / 2;
  left = Math.min(Math.max(left, COLLISION_PADDING), Math.max(COLLISION_PADDING, vw - width - COLLISION_PADDING));
  const top = flip ? anchor.top - SIDE_OFFSET - panel_height : anchor.bottom + SIDE_OFFSET;

  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.dataset.side = side;
  const origin_x = Math.min(Math.max(anchor.left + anchor.width / 2 - left, 0), width);
  panel.style.setProperty('--transform-origin', `${origin_x}px ${flip ? '100%' : '0'}`);
}

let lock_count = 0;
let saved_overflow = '';
let saved_padding = '';

function lock_scroll() {
  if (lock_count++ > 0) return;
  const scrollbar = window.innerWidth - document.documentElement.clientWidth;
  saved_overflow = document.body.style.overflow;
  saved_padding = document.body.style.paddingRight;
  document.body.style.overflow = 'hidden';
  if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
}

function unlock_scroll() {
  if (lock_count === 0 || --lock_count > 0) return;
  document.body.style.overflow = saved_overflow;
  document.body.style.paddingRight = saved_padding;
}

const options_of = (list: HTMLElement) =>
  [...list.querySelectorAll<HTMLElement>('[role="option"]')].filter((o) => !o.hasAttribute('data-disabled'));

function highlight(list: HTMLElement, option: HTMLElement | null, scroll = true) {
  for (const o of list.querySelectorAll<HTMLElement>('[data-highlighted]')) o.removeAttribute('data-highlighted');
  if (!option) return;
  option.setAttribute('data-highlighted', '');
  option.focus({ preventScroll: true });
  if (scroll) option.scrollIntoView({ block: 'nearest' });
}

let typeahead = '';
let typeahead_timer = 0;

function on_listbox_key(list: HTMLElement, event: KeyboardEvent) {
  const options = options_of(list);
  if (options.length === 0) return;
  const current = list.querySelector<HTMLElement>('[data-highlighted]');
  const index = current ? options.indexOf(current) : -1;
  let next: HTMLElement | undefined;
  switch (event.key) {
    case 'ArrowDown':
      next = options[Math.min(index + 1, options.length - 1)];
      break;
    case 'ArrowUp':
      next = options[Math.max(index - 1, 0)];
      break;
    case 'Home':
    case 'PageUp':
      next = options[0];
      break;
    case 'End':
    case 'PageDown':
      next = options.at(-1);
      break;
    case 'Enter':
    case ' ':
      if (event.key === ' ' && typeahead) break;
      event.preventDefault();
      current?.click();
      return;
    case 'Tab':
      event.preventDefault();
      return;
    default:
      if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        typeahead += event.key.toLowerCase();
        clearTimeout(typeahead_timer);
        typeahead_timer = window.setTimeout(() => (typeahead = ''), 1000);
        const start = Math.max(index, 0);
        const ordered = [...options.slice(start + (typeahead.length === 1 ? 1 : 0)), ...options.slice(0, start + 1)];
        next = ordered.find((o) => (o.textContent ?? '').trim().toLowerCase().startsWith(typeahead));
      }
  }
  if (next) {
    event.preventDefault();
    highlight(list, next);
  }
}

function on_toggle(panel: HTMLElement, open: boolean) {
  panel.dataset.state = open ? 'open' : 'closed';
  for (const trigger of document.querySelectorAll<HTMLElement>(`[popovertarget="${CSS.escape(panel.id)}"]`)) {
    trigger.dataset.state = open ? 'open' : 'closed';
    trigger.setAttribute('aria-expanded', String(open));
  }
  const listbox = panel.getAttribute('role') === 'listbox';
  if (panel.hasAttribute('data-scroll-lock')) {
    if (open) lock_scroll();
    else unlock_scroll();
  }
  if (!open) return;
  place(panel);
  if (listbox) {
    const selected = panel.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    highlight(panel, selected ?? options_of(panel)[0] ?? null);
    selected?.scrollIntoView({ block: 'center' });
  }
  const autofocus = panel.dataset.autofocus;
  if (autofocus) requestAnimationFrame(() => panel.querySelector<HTMLElement>(autofocus)?.focus());
}

export function init_floating() {
  document.addEventListener(
    'toggle',
    (event) => {
      const panel = event.target as HTMLElement;
      if (!(panel instanceof HTMLElement) || !panel.hasAttribute('data-floating')) return;
      on_toggle(panel, (event as ToggleEvent).newState === 'open');
    },
    true
  );
  const reposition = () => {
    for (const panel of document.querySelectorAll<HTMLElement>('[data-floating]:popover-open')) place(panel);
  };
  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, true);

  document.addEventListener('keydown', (event) => {
    const list = (event.target as Element | null)?.closest<HTMLElement>('[role="listbox"][data-floating]');
    if (list) on_listbox_key(list, event);
  });
  document.addEventListener('pointermove', (event) => {
    const option = (event.target as Element | null)?.closest<HTMLElement>('[role="option"]');
    const list = option?.closest<HTMLElement>('[role="listbox"]');
    if (option && list && !option.hasAttribute('data-highlighted')) highlight(list, option, false);
  });
  // Runs after the option's own (Topcoat) click handler: close and return focus.
  document.addEventListener('click', (event) => {
    const option = (event.target as Element | null)?.closest<HTMLElement>('[role="option"]');
    const list = option?.closest<HTMLElement>('[role="listbox"][popover]');
    if (!option || !list) return;
    list.hidePopover();
    invoker_of(list)?.focus();
  });
}
