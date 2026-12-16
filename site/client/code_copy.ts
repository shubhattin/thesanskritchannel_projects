/**
 * Copy buttons on lekha code blocks. Port of `LekhaCodeBlockCopy.svelte`: each `<pre>` in
 * `[data-lekha-markdown]` gets a hover / focus-visible "Copy" control; a status region
 * announces the result.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

function base_svg() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    xmlns: SVG_NS,
    width: '16',
    height: '16',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  })) {
    svg.setAttribute(k, v);
  }
  return svg;
}

/** Lucide `copy` (v0). */
function icon_copy() {
  const svg = base_svg();
  const rect = document.createElementNS(SVG_NS, 'rect');
  for (const [k, v] of Object.entries({ width: '14', height: '14', x: '8', y: '8', rx: '2', ry: '2' })) rect.setAttribute(k, v);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2');
  svg.append(rect, path);
  return svg;
}

/** Lucide `check` (v0). */
function icon_check() {
  const svg = base_svg();
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M20 6 9 17l-5-5');
  svg.append(path);
  return svg;
}

function announce(message: string) {
  const region = document.querySelector('[data-copy-status]');
  if (region) region.textContent = message;
}

function enhance(container: HTMLElement) {
  for (const pre of container.querySelectorAll<HTMLPreElement>('pre')) {
    if (pre.closest('[data-code-block-copy]')) continue;
    const parent = pre.parentNode;
    if (!parent) continue;
    const wrap = document.createElement('div');
    wrap.className = 'lekha-code-block-copy group relative z-0';
    wrap.setAttribute('data-code-block-copy', '');
    parent.insertBefore(wrap, pre);
    wrap.appendChild(pre);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      'lekha-code-copy-btn absolute right-2 top-2 z-10 inline-flex min-h-9 min-w-9 items-center justify-center rounded-md border border-border bg-card/95 text-foreground shadow-sm backdrop-blur transition-opacity duration-150 pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100';
    btn.setAttribute('aria-label', 'Copy code');
    const holder = document.createElement('span');
    holder.className = 'lekha-code-copy-icon inline-flex [&>svg]:size-4';
    holder.appendChild(icon_copy());
    btn.appendChild(holder);
    btn.addEventListener('click', async () => {
      const text = pre.querySelector('code')?.innerText ?? pre.innerText;
      const reset = () =>
        window.setTimeout(() => {
          btn.setAttribute('aria-label', 'Copy code');
          holder.replaceChildren(icon_copy());
        }, 2200);
      try {
        await navigator.clipboard.writeText(text);
        holder.replaceChildren(icon_check());
        btn.setAttribute('aria-label', 'Copied');
        announce('Code copied');
      } catch {
        btn.setAttribute('aria-label', 'Copy failed');
        announce('Copy failed');
      }
      reset();
    });
    wrap.appendChild(btn);
  }
}

export function scan_code_blocks() {
  if (!navigator.clipboard?.writeText) return;
  for (const root of document.querySelectorAll<HTMLElement>('[data-lekha-markdown]')) enhance(root);
}
