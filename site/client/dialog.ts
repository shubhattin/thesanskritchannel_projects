/**
 * Modal dialogs (`Dialog` from bits-ui): the Rust `modal` component binds `data-open` to a
 * signal; this opens it with `showModal()` (focus trap, inert page, Escape) and closes it.
 * Closing from the browser fires `close`, which the component maps back to the signal.
 */
function sync(dialog: HTMLDialogElement) {
  const want = dialog.dataset.open === 'true';
  if (want && !dialog.open) {
    dialog.showModal();
    focus_on_open(dialog);
    dialog.dispatchEvent(new CustomEvent('tsc:dialog-open', { bubbles: true }));
  } else if (!want && dialog.open) {
    dialog.close();
  }
}

/** `onOpenAutoFocus`: focus the search field, except on touch or narrow screens. */
function focus_on_open(dialog: HTMLDialogElement) {
  const target = dialog.dataset.autofocusWide;
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const narrow = window.innerWidth < 640;
  if (target && !coarse && !narrow) {
    dialog.querySelector<HTMLElement>(target)?.focus();
  } else {
    dialog.focus();
  }
}

export function init_dialogs() {
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      if (r.target instanceof HTMLDialogElement && r.target.hasAttribute('data-modal')) sync(r.target);
    }
  });
  observer.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['data-open'] });
  for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[data-modal]')) sync(d);

  // Backdrop click: the panel is the <dialog> itself, so a click outside its box closes it.
  document.addEventListener('click', (event) => {
    const dialog = event.target;
    if (!(dialog instanceof HTMLDialogElement) || !dialog.hasAttribute('data-modal') || !dialog.open) return;
    const r = dialog.getBoundingClientRect();
    const inside = event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
    if (!inside) dialog.close();
  });
}
