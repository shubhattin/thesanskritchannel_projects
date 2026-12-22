<script lang="ts">
  import AlertCircle from '@lucide/svelte/icons/circle-alert';
  import ImageIcon from '@lucide/svelte/icons/image';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button';
  import * as Dialog from '$lib/components/ui/dialog';
  import { cn } from '$lib/utils';
  import { formatImageBytes } from '~/agents/image_attachments';
  import { composerImageSrc, type ComposerImage } from './image_upload';

  /**
   * Attached images as thumbnails: a spinner while uploading, an error state with retry, and a
   * click opens a larger preview. Without `onremove` / `onretry` (a sent message) read-only.
   */
  let {
    images,
    onremove,
    onretry,
    size = 'sm',
    class: className
  }: {
    images: readonly ComposerImage[];
    onremove?: (id: string) => void;
    onretry?: (id: string) => void;
    size?: 'sm' | 'md';
    class?: string;
  } = $props();

  let preview_open = $state(false);
  // Kept after closing so the dialog's content stays put during the close animation.
  let preview = $state.raw<{ name: string; src: string; image: ComposerImage } | null>(null);

  const open_preview = (image: ComposerImage) => {
    const src = composerImageSrc(image);
    if (!src) return;
    preview = { name: image.name, src, image };
    preview_open = true;
  };

  const details = (image: ComposerImage) => {
    const data = image.data;
    if (!data) return image.status === 'uploading' ? 'Uploading…' : '';
    return `${data.width} × ${data.height} · ${formatImageBytes(data.size)} · ${data.mediaType === 'image/webp' ? 'WebP' : 'JPEG'}`;
  };
</script>

{#if images.length > 0}
  <ul aria-label="Attached images" class={cn('flex flex-wrap gap-1.5', className)}>
    {#each images as image (image.id)}
      {@const src = composerImageSrc(image)}
      {@const failed = image.status === 'error'}
      <li class="relative">
        <button
          type="button"
          class={cn(
            'relative block cursor-pointer overflow-hidden rounded-lg border border-border/80 bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring',
            size === 'sm' ? 'size-14' : 'size-20',
            failed && 'border-destructive/60'
          )}
          title={failed
            ? `${image.name}: ${image.error ?? 'Upload failed'}${onretry ? ' (click to retry)' : ''}`
            : `Preview ${image.name}`}
          aria-label={failed && onretry ? `Retry ${image.name}` : `Preview ${image.name}`}
          onclick={() => {
            if (failed) onretry?.(image.id);
            else open_preview(image);
          }}
        >
          {#if src}
            <img
              {src}
              alt={image.name}
              loading="lazy"
              decoding="async"
              class="size-full object-cover"
            />
          {:else}
            <span class="flex size-full items-center justify-center text-muted-foreground">
              <ImageIcon class="size-5" />
            </span>
          {/if}
          {#if image.status === 'uploading'}
            <span
              class="absolute inset-0 flex items-center justify-center bg-background/55 text-foreground"
            >
              <LoaderCircle class="size-4 animate-spin" />
              <span class="sr-only">Uploading</span>
            </span>
          {:else if failed}
            <span
              class="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-background/75 text-destructive"
            >
              {#if onretry}
                <RotateCcw class="size-4" />
                <span class="text-[10px] font-medium">Retry</span>
              {:else}
                <AlertCircle class="size-4" />
              {/if}
            </span>
          {/if}
        </button>
        {#if onremove}
          <button
            type="button"
            aria-label={`Remove ${image.name}`}
            title="Remove"
            onclick={() => onremove(image.id)}
            class="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-foreground/80 shadow-sm transition-colors hover:text-foreground"
          >
            <X class="size-3" />
          </button>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<Dialog.Root bind:open={preview_open}>
  <Dialog.Content class="flex max-h-[min(90dvh,56rem)] flex-col gap-0 p-0 sm:max-w-3xl">
    {#if preview}
      {@const current = preview}
      <!-- Follow the chip: its local preview is swapped for the display route once uploaded. -->
      {@const live = images.find((image) => image.id === current.image.id)}
      {@const src = (live && composerImageSrc(live)) ?? current.src}
      <Dialog.Header class="gap-1 border-b border-border/70 p-4 pr-10">
        <Dialog.Title class="flex min-w-0 items-center gap-2 text-sm">
          <ImageIcon class="size-3.5 shrink-0 text-muted-foreground" />
          <span class="truncate">{current.name}</span>
        </Dialog.Title>
        <Dialog.Description class="text-xs">{details(live ?? current.image)}</Dialog.Description>
      </Dialog.Header>
      <div class="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/20 p-4">
        <img {src} alt={current.name} class="max-h-[70dvh] max-w-full rounded-md object-contain" />
      </div>
      <Dialog.Footer class="border-t border-border/70 p-3">
        {#if onremove && live}
          <Button
            size="sm"
            variant="outline"
            onclick={() => {
              onremove(current.image.id);
              preview_open = false;
            }}
          >
            <X />
            Remove
          </Button>
        {/if}
        <Button size="sm" variant="outline" onclick={() => (preview_open = false)}>Close</Button>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
