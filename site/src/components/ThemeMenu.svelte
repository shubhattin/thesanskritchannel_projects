<script lang="ts">
  import * as Popover from '~/lib/components/ui/popover';
  import Sun from '@lucide/svelte/icons/sun';
  import Moon from '@lucide/svelte/icons/moon';
  import Monitor from '@lucide/svelte/icons/monitor';
  import type { ThemeMode } from '$lib/theme-runtime';

  let {
    open = $bindable(false),
    id,
    anchor,
    current,
    onselect
  }: {
    open?: boolean;
    id: string;
    /** The button that opens the menu; `ThemeSwitcher` owns it. */
    anchor: HTMLButtonElement | null;
    current: ThemeMode;
    onselect: (mode: ThemeMode) => void;
  } = $props();

  const modes: { mode: ThemeMode; label: string; icon: typeof Sun }[] = [
    { mode: 'system', label: 'System', icon: Monitor },
    { mode: 'light', label: 'Light', icon: Sun },
    { mode: 'dark', label: 'Dark', icon: Moon }
  ];
</script>

<Popover.Root bind:open>
  <Popover.Content {id} customAnchor={anchor} side="bottom" align="end" class="w-36 p-1">
    {#each modes as { mode, label, icon: Icon }}
      <button
        type="button"
        class="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none
          {current === mode
          ? 'bg-accent font-medium text-accent-foreground'
          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'}"
        onclick={() => onselect(mode)}
      >
        <Icon class="size-3.5" aria-hidden="true" />
        {label}
      </button>
    {/each}
  </Popover.Content>
</Popover.Root>
