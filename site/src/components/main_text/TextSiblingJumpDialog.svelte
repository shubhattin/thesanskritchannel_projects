<script lang="ts">
  import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';

  export type SiblingJumpItem = {
    href: string;
    name_display: string;
    name_dev: string;
    disabled?: boolean;
  };

  type Props = {
    items: SiblingJumpItem[];
    /** 1-based position of the current page within `items`; null when unknown. */
    current_position: number | null;
    /** Plural label for the sibling level, e.g. "Chapters". */
    level_label: string;
    /** Display name of the parent (dialog title). */
    parent_name: string;
    script_font_class: string;
  };

  let { items, current_position, level_label, parent_name, script_font_class }: Props = $props();

  let open = $state(false);

  /**
   * The dialog brings the fuzzy search, transliteration typing and dialog code. The text pages
   * only render its button, so it is fetched when that is hovered, focused or pressed.
   */
  let JumpList = $state.raw<typeof import('./TextSiblingJumpList.svelte').default>();

  async function loadList() {
    JumpList ??= (await import('./TextSiblingJumpList.svelte')).default;
  }

  function preloadList() {
    // A failed preload is retried by the click.
    loadList().catch(() => {});
  }

  async function openList() {
    await loadList();
    open = true;
  }
</script>

{#if items.length > 1}
  <div class="flex w-full justify-center">
    <button
      type="button"
      onpointerenter={preloadList}
      onfocus={preloadList}
      onclick={openList}
      aria-haspopup="dialog"
      title="Browse all {items.length} {level_label.toLowerCase()}"
      class="inline-flex items-center gap-1.5 rounded-full border bg-card px-3.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:border-primary/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <LayoutGridIcon class="size-3.5" aria-hidden="true" />
      All {items.length}
      {level_label.toLowerCase()}
    </button>
  </div>

  {#if JumpList}
    <JumpList
      bind:open
      {items}
      {current_position}
      {level_label}
      {parent_name}
      {script_font_class}
    />
  {/if}
{/if}
