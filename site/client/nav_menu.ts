/**
 * Hover behaviour of the header "Tools" menu. Port of bits-ui NavigationMenu (shadcn
 * `delayDuration` 200ms): hovering the trigger opens after 200ms; leaving the trigger or
 * the content closes after 150ms, and re-entering the content cancels the pending close.
 * A click while the pointer-move open happened less than 300ms ago is ignored, a click or
 * Escape close is not undone by pointer movement until the pointer re-enters the trigger.
 * The open state itself lives in a Topcoat signal toggled by the trigger's click handler,
 * so changes are made by dispatching a (bypassed) click on the trigger.
 */
const OPEN_DELAY = 200;
const CLOSE_DELAY = 150;
const POINTER_OPEN_GUARD = 300;

const TRIGGER = '[data-nav-hover] > button';
const CONTENT = '[data-nav-hover] > [data-nav-content]';

let timer = 0;
let guard_timer = 0;
let pointer_opened = false;
let click_closed = false;
let escape_closed = false;
let programmatic = false;

const is_mouse = (e: Event) => (e as PointerEvent).pointerType === 'mouse';
const trigger_of = (el: Element | null) => el?.closest<HTMLElement>('[data-nav-hover]')?.querySelector<HTMLElement>(':scope > button') ?? null;
const is_open = (trigger: HTMLElement) => trigger.getAttribute('aria-expanded') === 'true';

/** Like bits-ui's debounced setValue: the latest request wins, restarting the timer. */
function schedule(trigger: HTMLElement, open: boolean, delay: number) {
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (is_open(trigger) === open) return;
    programmatic = true;
    trigger.click();
    programmatic = false;
  }, delay);
}

export function init_nav_menu() {
  const on = (type: string, handler: (e: Event, target: HTMLElement) => void, selector: string) =>
    document.addEventListener(
      type,
      (e) => {
        const target = e.target;
        if (target instanceof HTMLElement && target.matches(selector)) handler(e, target);
      },
      true
    );

  on('pointerenter', () => {
    click_closed = false;
    escape_closed = false;
  }, TRIGGER);

  on('pointermove', (e, trigger) => {
    if (!is_mouse(e) || click_closed || escape_closed || pointer_opened) return;
    schedule(trigger, true, is_open(trigger) ? CLOSE_DELAY : OPEN_DELAY);
    pointer_opened = true;
    clearTimeout(guard_timer);
    guard_timer = window.setTimeout(() => (pointer_opened = false), POINTER_OPEN_GUARD);
  }, TRIGGER);

  on('pointerleave', (e, trigger) => {
    if (!is_mouse(e)) return;
    schedule(trigger, false, CLOSE_DELAY);
    pointer_opened = false;
    clearTimeout(guard_timer);
  }, TRIGGER);

  on('pointerenter', () => clearTimeout(timer), CONTENT);

  on('pointerleave', (e, content) => {
    if (!is_mouse(e)) return;
    const trigger = trigger_of(content);
    if (trigger) schedule(trigger, false, CLOSE_DELAY);
  }, CONTENT);

  document.addEventListener(
    'click',
    (e) => {
      const target = e.target;
      if (programmatic || !(target instanceof Element)) return;
      const trigger = target.closest<HTMLElement>(TRIGGER);
      if (!trigger) return;
      if (pointer_opened) {
        // Opened by hover a moment ago: the click must not toggle it shut again.
        e.stopImmediatePropagation();
        e.preventDefault();
        return;
      }
      clearTimeout(timer);
      click_closed = is_open(trigger);
    },
    true
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      const trigger = document.querySelector<HTMLElement>(TRIGGER);
      if (trigger && is_open(trigger)) escape_closed = true;
    },
    true
  );
}
