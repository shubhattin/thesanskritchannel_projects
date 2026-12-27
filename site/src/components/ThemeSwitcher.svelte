<script lang="ts">
  import { onMount } from 'svelte';
  import Sun from '@lucide/svelte/icons/sun';
  import Moon from '@lucide/svelte/icons/moon';
  import SunMoon from '@lucide/svelte/icons/sun-moon';
  import {
    applyTheme,
    getDarkMql,
    syncSystemThemeListener,
    THEME_STORAGE_KEY,
    type ThemeMode
  } from '$lib/theme-runtime';

  const menu_id = $props.id();

  let current: ThemeMode = $state('system');
  let open = $state(false);
  let trigger = $state<HTMLButtonElement | null>(null);

  /**
   * The menu brings the popover and positioning code, which no other part of the header needs:
   * it is fetched when the button is hovered, focused or pressed.
   */
  let ThemeMenu = $state.raw<typeof import('./ThemeMenu.svelte').default>();

  async function loadMenu() {
    ThemeMenu ??= (await import('./ThemeMenu.svelte')).default;
  }

  function preloadMenu() {
    // A failed preload is retried by the click.
    loadMenu().catch(() => {});
  }

  async function toggleMenu() {
    if (open) {
      open = false;
      return;
    }
    await loadMenu();
    open = true;
  }

  function init() {
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'light' || stored === 'dark') current = stored;
      else current = 'system';
    } catch {
      current = 'system';
    }
  }

  onMount(() => {
    init();
  });

  function setMode(mode: ThemeMode) {
    current = mode;
    const prefersDark = getDarkMql().matches;
    const isDark = mode === 'dark' || (mode === 'system' && prefersDark);

    applyTheme(isDark);

    try {
      if (mode === 'system') {
        localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        localStorage.setItem(THEME_STORAGE_KEY, mode);
      }
    } catch {}

    syncSystemThemeListener();

    open = false;
  }
</script>

<button
  bind:this={trigger}
  type="button"
  class="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
  aria-label="Change Theme"
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-controls={open ? menu_id : undefined}
  onpointerenter={preloadMenu}
  onfocus={preloadMenu}
  onclick={toggleMenu}
>
  {#if current === 'light'}
    <Sun class="size-4" aria-hidden="true" />
  {:else if current === 'dark'}
    <Moon class="size-4" aria-hidden="true" />
  {:else}
    <SunMoon class="size-4" aria-hidden="true" />
  {/if}
</button>

{#if ThemeMenu}
  <ThemeMenu bind:open id={menu_id} anchor={trigger} {current} onselect={setMode} />
{/if}
