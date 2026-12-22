<script lang="ts" module>
  import { fileExtension } from '~/agents/text_attachments';

  type AttachmentKind = 'sheet' | 'code' | 'text';

  const CODE_EXTENSIONS = new Set([
    '.json',
    '.jsonl',
    '.xml',
    '.yaml',
    '.yml',
    '.sql',
    '.html',
    '.htm',
    '.css'
  ]);

  const attachmentKind = (name: string): AttachmentKind => {
    const ext = fileExtension(name);
    if (ext === '.csv' || ext === '.tsv') return 'sheet';
    if (CODE_EXTENSIONS.has(ext)) return 'code';
    return 'text';
  };
</script>

<script lang="ts">
  import CornerDownLeft from '@lucide/svelte/icons/corner-down-left';
  import FileCode from '@lucide/svelte/icons/file-code';
  import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
  import FileText from '@lucide/svelte/icons/file-text';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button';
  import * as Dialog from '$lib/components/ui/dialog';
  import { cn } from '$lib/utils';
  import { countLines, formatAttachmentSize } from '~/agents/text_attachments';
  import type { TextAttachmentData } from '~/agents/ui_message';

  /**
   * Attached plain-text files (or large pastes) as compact chips: removable in the composer,
   * click to inspect the full content in a dialog, and pasted chips can be unwrapped back inline.
   * Without `onremove` / `onunwrap` (a sent message) the chips are read-only.
   */
  let {
    attachments,
    onremove,
    onunwrap,
    class: className
  }: {
    attachments: readonly TextAttachmentData[];
    onremove?: (id: string) => void;
    onunwrap?: (attachment: TextAttachmentData) => void;
    class?: string;
  } = $props();

  let preview_open = $state(false);
  // Kept after closing so the dialog's content stays put during the close animation.
  let preview = $state<TextAttachmentData | null>(null);

  const open_preview = (file: TextAttachmentData) => {
    preview = file;
    preview_open = true;
  };

  const CHIP =
    'inline-flex h-7 max-w-64 items-center gap-1.5 rounded-lg border border-border/80 bg-muted/50 pl-2 text-xs font-medium text-foreground';
</script>

{#snippet attachment_icon(name: string)}
  {@const kind = attachmentKind(name)}
  {#if kind === 'sheet'}
    <FileSpreadsheet class="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
  {:else if kind === 'code'}
    <FileCode class="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
  {:else}
    <FileText class="size-3.5 shrink-0 text-muted-foreground" />
  {/if}
{/snippet}

{#if attachments.length > 0}
  <ul aria-label="Attached text files" class={cn('flex flex-wrap gap-1.5', className)}>
    {#each attachments as file (file.id)}
      {@const size_label = formatAttachmentSize(file.content.length)}
      <li class="min-w-0">
        <span
          class={cn(
            CHIP,
            onremove ? 'pr-0.5' : 'pr-2 transition-colors hover:border-foreground/25'
          )}
        >
          <button
            type="button"
            onclick={() => open_preview(file)}
            title={`Preview ${file.name} (${size_label})`}
            class="flex min-w-0 cursor-pointer items-center gap-1.5 text-left outline-none hover:text-primary focus-visible:text-primary"
          >
            {@render attachment_icon(file.name)}
            <span class="truncate">{file.name}</span>
            <span class="shrink-0 text-[10.5px] font-normal text-muted-foreground tabular-nums">
              {size_label}
            </span>
          </button>
          {#if onunwrap && file.source === 'paste'}
            <button
              type="button"
              aria-label={`Insert ${file.name} back into message`}
              title="Insert back into message box"
              onclick={() => onunwrap(file)}
              class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
            >
              <CornerDownLeft class="size-3" />
            </button>
          {/if}
          {#if onremove}
            <button
              type="button"
              aria-label={`Remove ${file.name}`}
              title="Remove"
              onclick={() => onremove(file.id)}
              class="rounded-md p-1 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
            >
              <X class="size-3" />
            </button>
          {/if}
        </span>
      </li>
    {/each}
  </ul>
{/if}

<Dialog.Root bind:open={preview_open}>
  <Dialog.Content class="flex max-h-[min(85dvh,48rem)] flex-col gap-0 p-0 sm:max-w-2xl">
    {#if preview}
      {@const file = preview}
      <Dialog.Header class="gap-1 border-b border-border/70 p-4 pr-10">
        <Dialog.Title class="flex min-w-0 items-center gap-2 text-sm">
          {@render attachment_icon(file.name)}
          <span class="truncate">{file.name}</span>
        </Dialog.Title>
        <Dialog.Description class="text-xs">
          {file.media_type} · {countLines(file.content).toLocaleString()} lines ·
          {file.content.length.toLocaleString()} characters
        </Dialog.Description>
      </Dialog.Header>
      <div class="min-h-0 flex-1 overflow-auto bg-muted/20 p-4">
        <pre
          class="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-foreground">{file.content}</pre>
      </div>
      <Dialog.Footer class="border-t border-border/70 p-3">
        {#if onunwrap && file.source === 'paste'}
          <Button
            size="sm"
            variant="outline"
            onclick={() => {
              onunwrap(file);
              preview_open = false;
            }}
          >
            <CornerDownLeft />
            Insert into message
          </Button>
        {/if}
        <Button size="sm" variant="outline" onclick={() => (preview_open = false)}>Close</Button>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
