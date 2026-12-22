<script lang="ts">
  import type { Snippet } from 'svelte';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Square from '@lucide/svelte/icons/square';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Mic from '@lucide/svelte/icons/mic';
  import Paperclip from '@lucide/svelte/icons/paperclip';
  import X from '@lucide/svelte/icons/x';
  import { nanoid } from 'nanoid';
  import { onDestroy } from 'svelte';
  import { toast } from 'svelte-sonner';
  import * as InputGroup from '$lib/components/ui/input-group';
  import { cn } from '$lib/utils';
  import { formatDuration } from '~/lib/voice/wav';
  import VoiceWaveform from '~/components/voice/VoiceWaveform.svelte';
  import { insertTranscript, type TextSelection } from '~/lib/voice/insert_transcript';
  import { VoiceInput } from '~/components/voice/voice_input.svelte';
  import {
    LARGE_PASTE_THRESHOLD,
    TEXT_FILE_ACCEPT,
    isAllowedTextFile,
    mergeValidatedAttachments,
    pastedTextAttachment,
    readTextAttachmentFiles,
    validateMessageAttachments
  } from '~/agents/text_attachments';
  import {
    IMAGE_FILE_ACCEPT,
    MAX_CHAT_IMAGE_ATTACHMENTS,
    MAX_IMAGE_ATTACHMENTS,
    MAX_IMAGE_INPUT_BYTES,
    isAcceptedImageFile,
    isImageFile,
    nextPastedImageName,
    validateMessageImages
  } from '~/agents/image_attachments';
  import type { ImageAttachmentData, TextAttachmentData } from '~/agents/ui_message';
  import ImageAttachmentChips from '../attachments/ImageAttachmentChips.svelte';
  import TextAttachmentChips from '../attachments/TextAttachmentChips.svelte';
  import {
    discardAgentImage,
    prepareImage,
    uploadAgentImage,
    type ComposerImage
  } from '../attachments/image_upload';
  import type { ComposerMessage } from './composer_message';

  /** How a take ends: its text goes into the field, or is sent as a message straight away. */
  type VoiceFinish = 'insert' | 'send';

  /**
   * Message field: Enter sends, Shift+Enter adds a line, Stop while the agent replies.
   * The mic records speech and transcribes it. While recording, the mic button puts the text in
   * the field at the caret; send (or Enter) sends the message with it.
   * Text files and images attach via the paperclip, drag-and-drop or paste; a paste longer than
   * `LARGE_PASTE_THRESHOLD` becomes a `pasted-text.txt` chip instead of flooding the field.
   * Images are resized in the browser and uploaded right away; sending waits for the uploads.
   */
  let {
    onsend,
    onqueue,
    onstop,
    busy,
    placeholder = 'Message the agent…',
    toolbar,
    autofocus = false,
    chat_attachment_chars = 0,
    chat_image_count = 0
  }: {
    onsend: (message: ComposerMessage) => void;
    /**
     * Called instead of `onsend` while busy, so the message waits for the in-flight reply.
     * Absent: the composer locks while busy (e.g. the new-chat screen).
     */
    onqueue?: (message: ComposerMessage) => void;
    onstop?: () => void;
    busy: boolean;
    placeholder?: string;
    /** Left side of the bottom bar (e.g. the model picker). */
    toolbar?: Snippet;
    autofocus?: boolean;
    /** Attached text already in the chat (sent and queued): counts toward the chat-wide cap. */
    chat_attachment_chars?: number;
    /** Images already in the chat (sent and queued): counts toward the chat-wide cap. */
    chat_image_count?: number;
  } = $props();

  let text = $state('');
  // Raw (no deep proxy): always replaced, never mutated, and sent / stored as plain objects.
  let attachments = $state.raw<TextAttachmentData[]>([]);
  let images = $state.raw<ComposerImage[]>([]);
  /** File reads in flight: sending waits for them. */
  let reading_files = $state(0);
  /** Image uploads in flight: sending waits for them too. */
  const uploading_images = $derived(images.some((image) => image.status === 'uploading'));
  let dragging_files = $state(false);
  // Enter/leave fire for every child the drag crosses: count them so the overlay doesn't flicker.
  let drag_depth = 0;
  let textarea = $state<HTMLTextAreaElement | null>(null);
  let file_input = $state<HTMLInputElement | null>(null);
  const can_queue = $derived(busy && onqueue !== undefined);
  const can_send = $derived(
    reading_files === 0 &&
      !uploading_images &&
      (text.trim().length > 0 || attachments.length > 0 || images.length > 0) &&
      (!busy || can_queue)
  );

  /** Whether the message went out (the field is only cleared when it did). */
  const submit = () => {
    if (reading_files > 0 || uploading_images) return false;
    const value = text.trim();
    if (value.length === 0 && attachments.length === 0 && images.length === 0) return false;
    if (!can_queue && busy) return false;
    if (images.some((image) => image.status === 'error')) {
      toast.error('Retry or remove the image that failed to upload.');
      return false;
    }
    const ready = images.flatMap((image) => (image.data ? [image.data] : []));
    // Validate before clearing: a refused message keeps its text and files.
    const error =
      validateMessageAttachments(attachments, chat_attachment_chars) ??
      validateMessageImages(ready, chat_image_count);
    if (error) {
      toast.error(error);
      return false;
    }
    const message: ComposerMessage = { text: value, attachments: [...attachments], images: ready };
    if (can_queue) onqueue?.(message);
    else onsend(message);
    text = '';
    attachments = [];
    images.forEach(revoke_preview);
    images = [];
    return true;
  };

  /** Put a queued message (text, files and images) back into the composer for editing. */
  export function setMessage(message: ComposerMessage) {
    // Uploads in the composer that the restored message doesn't carry are dropped.
    const kept = new Set(message.images.map((image) => image.key));
    for (const image of images) {
      revoke_preview(image);
      if (image.data && !kept.has(image.data.key)) discardAgentImage(image.data.key);
    }
    text = message.text;
    attachments = [...message.attachments];
    images = message.images.map(ready_image);
    textarea?.focus();
  }

  const ready_image = (data: ImageAttachmentData): ComposerImage => ({
    id: data.id,
    name: data.name,
    status: 'ready',
    data
  });

  const revoke_preview = (image: ComposerImage) => {
    if (image.preview_url) URL.revokeObjectURL(image.preview_url);
  };

  const update_image = (id: string, patch: Partial<ComposerImage>) => {
    images = images.map((image) => (image.id === id ? { ...image, ...patch } : image));
  };

  /** Resize, encode and upload one image chip; a chip removed meanwhile discards its upload. */
  const upload_image = async (id: string, file: File) => {
    try {
      const prepared = await prepareImage(file);
      const uploaded = await uploadAgentImage(prepared);
      const current = images.find((image) => image.id === id);
      if (!current || current.status !== 'uploading') {
        discardAgentImage(uploaded.key);
        return;
      }
      const name =
        uploaded.mediaType === 'image/jpeg'
          ? current.name.replace(/^(pasted-image-\d+)\.webp$/, '$1.jpg')
          : current.name;
      revoke_preview(current);
      update_image(id, {
        status: 'ready',
        name,
        preview_url: undefined,
        file: undefined,
        error: undefined,
        data: {
          id,
          key: uploaded.key,
          name,
          mediaType: uploaded.mediaType,
          size: uploaded.size,
          width: prepared.width,
          height: prepared.height
        }
      });
    } catch (error) {
      if (!images.some((image) => image.id === id)) return;
      const message = error instanceof Error ? error.message : 'Upload failed';
      update_image(id, { status: 'error', error: message });
      toast.error(
        `Could not attach “${images.find((image) => image.id === id)?.name}”: ${message}`
      );
    }
  };

  /** Check type, size and the per-message / chat-wide counts, then upload each image. */
  const add_images = (files: readonly File[], source: 'file' | 'paste') => {
    const accepted: File[] = [];
    for (const file of files) {
      if (!isAcceptedImageFile(file)) {
        toast.error(`“${file.name}” is not a supported image (PNG, JPEG, WebP or GIF).`);
      } else if (file.size > MAX_IMAGE_INPUT_BYTES) {
        toast.error(`“${file.name}” is larger than ${MAX_IMAGE_INPUT_BYTES / (1024 * 1024)} MB.`);
      } else {
        accepted.push(file);
      }
    }
    if (accepted.length === 0) return;
    const message_room = MAX_IMAGE_ATTACHMENTS - images.length;
    const chat_room = MAX_CHAT_IMAGE_ATTACHMENTS - chat_image_count - images.length;
    const room = Math.max(0, Math.min(message_room, chat_room));
    if (accepted.length > room) {
      toast.error(
        chat_room < message_room
          ? `A chat holds at most ${MAX_CHAT_IMAGE_ATTACHMENTS} images; start a new chat to attach more.`
          : `You can attach up to ${MAX_IMAGE_ATTACHMENTS} images per message.`
      );
    }
    const names = images.map((image) => image.name);
    const added = accepted.slice(0, room).map((file): ComposerImage => {
      const name = source === 'paste' ? nextPastedImageName(names) : file.name.slice(0, 200);
      names.push(name);
      return {
        id: nanoid(12),
        name: name || 'image',
        status: 'uploading',
        preview_url: URL.createObjectURL(file),
        file
      };
    });
    if (added.length === 0) return;
    images = [...images, ...added];
    for (const image of added) if (image.file) void upload_image(image.id, image.file);
  };

  const retry_image = (id: string) => {
    const image = images.find((item) => item.id === id);
    if (!image?.file || image.status !== 'error') return;
    update_image(id, { status: 'uploading', error: undefined });
    void upload_image(id, image.file);
  };

  const remove_image = (id: string) => {
    const image = images.find((item) => item.id === id);
    if (!image) return;
    revoke_preview(image);
    if (image.data) discardAgentImage(image.data.key);
    images = images.filter((item) => item.id !== id);
  };

  // Unsent uploads are left to the lifecycle rule (a new chat's first message is still on its
  // way when this unmounts); only the local previews go.
  onDestroy(() => images.forEach(revoke_preview));

  /** Images go to the upload path, everything else to the text-file reader. */
  const add_files = (files: readonly File[], source: 'file' | 'paste') => {
    const image_files = files.filter((file) => isImageFile(file));
    const other_files = files.filter((file) => !isImageFile(file));
    if (image_files.length > 0) add_images(image_files, source);
    if (other_files.length > 0) void attach_files(other_files);
  };

  const attach_files = async (files: readonly File[]) => {
    if (files.length === 0) return;
    reading_files += 1;
    try {
      const { added, errors } = await readTextAttachmentFiles(files, attachments, () => nanoid(12));
      // Merge into the list as it is now: another read may have finished meanwhile.
      const merged = mergeValidatedAttachments(attachments, added);
      attachments = merged.next;
      for (const message of [...errors, ...merged.errors]) toast.error(message);
    } finally {
      reading_files = Math.max(0, reading_files - 1);
    }
  };

  const handle_paste = (event: ClipboardEvent) => {
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    let pasted_files = Array.from(clipboard.files);
    if (pasted_files.length === 0) {
      pasted_files = Array.from(clipboard.items)
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .flatMap((item) => item.getAsFile() ?? []);
    }
    const pasted_text = clipboard.getData('text/plain');
    // Only take the file path when the clipboard holds a supported text file (or no plain text,
    // e.g. a screenshot): spreadsheet and doc apps put an image of the selection next to its text.
    const supported = pasted_files.filter((file) => isAllowedTextFile(file));
    if (pasted_files.length > 0 && (supported.length > 0 || pasted_text.length === 0)) {
      event.preventDefault();
      add_files(
        supported.length > 0
          ? pasted_files.filter((file) => isAllowedTextFile(file) || isAcceptedImageFile(file))
          : pasted_files,
        'paste'
      );
      return;
    }
    if (pasted_text.length <= LARGE_PASTE_THRESHOLD) return;
    event.preventDefault();
    const pasted = pastedTextAttachment(pasted_text, attachments, () => nanoid(12));
    if (pasted.error !== undefined) {
      toast.error(pasted.error);
      return;
    }
    const merged = mergeValidatedAttachments(attachments, [pasted.attachment]);
    attachments = merged.next;
    if (merged.errors.length > 0) for (const message of merged.errors) toast.error(message);
    else toast.info(`Attached large paste as ${pasted.attachment.name}`);
  };

  const remove_attachment = (id: string) => {
    attachments = attachments.filter((item) => item.id !== id);
  };

  /** Put a pasted chip's text back into the field at the caret. */
  const unwrap_attachment = (attachment: TextAttachmentData) => {
    remove_attachment(attachment.id);
    const start = textarea?.selectionStart ?? text.length;
    const end = textarea?.selectionEnd ?? text.length;
    text = `${text.slice(0, start)}${attachment.content}${text.slice(end)}`;
    const caret = start + attachment.content.length;
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(caret, caret);
    });
  };

  const has_dragged_files = (event: DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  $effect(() => {
    if (autofocus) textarea?.focus();
  });

  // The caret when recording started: the take goes there, keeping whatever was typed around it.
  let voice_selection: TextSelection | null = null;
  // Which button ended the take: the mic puts the text in the field, send sends it too.
  let voice_finish = $state<VoiceFinish>('insert');
  const voice = new VoiceInput((spoken) => {
    const inserted = insertTranscript(text, spoken, voice_selection);
    text = inserted.text;
    // Sending can be refused (busy without a queue): the text then just stays in the field.
    if (voice_finish === 'send' && submit()) return;
    requestAnimationFrame(() => {
      textarea?.focus();
      textarea?.setSelectionRange(inserted.caret, inserted.caret);
    });
  });
  const transcribing = $derived(voice.status === 'transcribing');
  onDestroy(() => voice.cancel());

  const start_voice = () => {
    voice_selection = textarea
      ? { start: textarea.selectionStart, end: textarea.selectionEnd }
      : null;
    // A take cut off by the time limit only fills the field.
    voice_finish = 'insert';
    void voice.start();
  };

  const finish_voice = (finish: VoiceFinish) => {
    voice_finish = finish;
    voice.stop();
  };

  // While recording: Enter stops and sends, Escape throws the take away.
  $effect(() => {
    if (!voice.active) return;
    const on_key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        voice.cancel();
      } else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        if (!transcribing) finish_voice('send');
      }
    };
    window.addEventListener('keydown', on_key);
    return () => window.removeEventListener('keydown', on_key);
  });
</script>

<form
  class="w-full"
  onsubmit={(event) => {
    event.preventDefault();
    submit();
  }}
>
  <input
    bind:this={file_input}
    type="file"
    accept={`${IMAGE_FILE_ACCEPT},${TEXT_FILE_ACCEPT}`}
    multiple
    hidden
    onchange={(event) => {
      const picked = Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value = '';
      add_files(picked, 'file');
    }}
  />
  <!-- Focus ring on focus-within, not the group's default focus-visible: after the autofocus,
       Chrome only flips :focus-visible on at the first keypress, so the ring popped in mid-typing. -->
  <InputGroup.Root
    class={cn(
      'rounded-2xl bg-card shadow-sm transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-card',
      dragging_files && 'border-primary ring-2 ring-primary/30'
    )}
    ondragenter={(event) => {
      if (!has_dragged_files(event)) return;
      event.preventDefault();
      drag_depth += 1;
      dragging_files = true;
    }}
    ondragover={(event) => {
      if (!has_dragged_files(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    }}
    ondragleave={(event) => {
      if (!has_dragged_files(event)) return;
      event.preventDefault();
      drag_depth = Math.max(0, drag_depth - 1);
      if (drag_depth === 0) dragging_files = false;
    }}
    ondrop={(event) => {
      if (!has_dragged_files(event)) return;
      event.preventDefault();
      drag_depth = 0;
      dragging_files = false;
      add_files(Array.from(event.dataTransfer?.files ?? []), 'file');
    }}
  >
    {#if dragging_files}
      <div
        class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-primary/10 backdrop-blur-[1px]"
      >
        <span
          class="rounded-lg border border-primary/40 bg-background/95 px-3 py-1.5 text-xs font-medium text-primary shadow-sm"
        >
          Drop images or text files to attach
        </span>
      </div>
    {/if}
    {#if attachments.length > 0 || images.length > 0}
      <InputGroup.Addon align="block-start" class="cursor-default flex-wrap gap-1.5 px-3 pt-2.5">
        {#if images.length > 0}
          <ImageAttachmentChips
            {images}
            onremove={remove_image}
            onretry={retry_image}
            class="w-full"
          />
        {/if}
        <TextAttachmentChips
          {attachments}
          onremove={remove_attachment}
          onunwrap={unwrap_attachment}
        />
      </InputGroup.Addon>
    {/if}
    {#if voice.active}
      <div
        class="flex min-h-[5.5rem] w-full items-center gap-3 px-3.5 pt-3 pb-2"
        role="status"
        aria-live="polite"
      >
        <span class="relative flex size-2.5 shrink-0">
          {#if !transcribing}
            <span class="absolute inline-flex size-full animate-ping rounded-full bg-red-500/70"
            ></span>
          {/if}
          <span
            class={cn(
              'relative inline-flex size-2.5 rounded-full',
              transcribing ? 'bg-muted-foreground/50' : 'bg-red-500'
            )}
          ></span>
        </span>
        <span
          class={cn(
            'w-10 shrink-0 font-mono text-sm tabular-nums',
            voice.maxSeconds - voice.elapsed <= 10 && !transcribing
              ? 'text-red-500'
              : 'text-muted-foreground'
          )}
        >
          {formatDuration(voice.elapsed)}
        </span>
        <div class="relative min-w-0 flex-1">
          <VoiceWaveform
            analyser={voice.analyser}
            class={transcribing ? 'animate-pulse text-muted-foreground/60' : undefined}
          />
          {#if transcribing}
            <span
              class="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground"
            >
              <LoaderCircle class="size-3.5 animate-spin" />
              <span class="rounded-md bg-card/80 px-1.5">Transcribing…</span>
            </span>
          {/if}
        </div>
        <span class="sr-only">{transcribing ? 'Transcribing' : 'Recording'}</span>
      </div>
    {/if}
    <InputGroup.Textarea
      bind:ref={textarea}
      hidden={voice.active}
      bind:value={text}
      {placeholder}
      aria-label="Message"
      rows={3}
      class="max-h-60 min-h-14 resize-none overflow-y-auto px-3.5 pt-3 text-base md:text-[15px]"
      onpaste={handle_paste}
      onkeydown={(event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          submit();
        }
      }}
    />
    <InputGroup.Addon align="block-end" class="gap-1 px-2 pb-2">
      {@render toolbar?.()}
      {#if voice.active}
        <InputGroup.Button
          variant="ghost"
          size="icon-sm"
          class="ml-auto rounded-full text-foreground/80 hover:text-foreground"
          aria-label="Discard recording"
          title="Discard (Esc)"
          onclick={voice.cancel}
        >
          <X />
        </InputGroup.Button>
        <InputGroup.Button
          variant="secondary"
          size="icon-sm"
          class="rounded-full text-red-600 hover:text-red-700 disabled:opacity-60 dark:text-red-400 dark:hover:text-red-300"
          aria-label="Stop and insert text"
          title="Stop and insert text"
          disabled={transcribing}
          onclick={() => finish_voice('insert')}
        >
          {#if transcribing && voice_finish === 'insert'}
            <LoaderCircle class="animate-spin" />
          {:else}
            <Mic />
          {/if}
        </InputGroup.Button>
        <InputGroup.Button
          variant="default"
          size="icon-sm"
          class="rounded-full disabled:opacity-60"
          aria-label="Stop and send"
          title="Stop and send (Enter)"
          disabled={transcribing}
          onclick={() => finish_voice('send')}
        >
          {#if transcribing && voice_finish === 'send'}
            <LoaderCircle class="animate-spin" />
          {:else}
            <ArrowUp />
          {/if}
        </InputGroup.Button>
      {:else}
        <InputGroup.Button
          variant="ghost"
          size="icon-sm"
          class="ml-auto rounded-full text-foreground/80 hover:text-foreground"
          aria-label="Voice input"
          title="Voice input"
          disabled={voice.status === 'requesting'}
          onclick={start_voice}
        >
          {#if voice.status === 'requesting'}
            <LoaderCircle class="animate-spin" />
          {:else}
            <Mic />
          {/if}
        </InputGroup.Button>
        <InputGroup.Button
          variant="ghost"
          size="icon-sm"
          class="rounded-full text-foreground/80 hover:text-foreground"
          aria-label="Attach images or text files"
          title="Attach images or text files (.txt, .csv, .md, .json…)"
          disabled={reading_files > 0}
          onclick={() => file_input?.click()}
        >
          {#if reading_files > 0}
            <LoaderCircle class="animate-spin" />
          {:else}
            <Paperclip />
          {/if}
        </InputGroup.Button>
      {/if}
      {#if !voice.active && busy && onstop}
        <InputGroup.Button
          variant="outline"
          size="icon-sm"
          class="rounded-full"
          aria-label="Stop"
          title="Stop the reply"
          onclick={onstop}
        >
          <Square class="size-3 fill-current" />
        </InputGroup.Button>
      {/if}
      {#if !voice.active && (!busy || can_queue)}
        <InputGroup.Button
          type="submit"
          variant="default"
          size="icon-sm"
          class="rounded-full transition-opacity duration-200 disabled:opacity-45"
          disabled={!can_send}
          aria-label={busy ? 'Queue message' : 'Send'}
          title={busy ? 'Queue — sends when the reply finishes' : 'Send'}
        >
          <ArrowUp />
        </InputGroup.Button>
      {/if}
    </InputGroup.Addon>
  </InputGroup.Root>
</form>
