<script lang="ts">
  import type { Snippet } from 'svelte';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Square from '@lucide/svelte/icons/square';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Mic from '@lucide/svelte/icons/mic';
  import X from '@lucide/svelte/icons/x';
  import { onDestroy } from 'svelte';
  import * as InputGroup from '$lib/components/ui/input-group';
  import { cn } from '$lib/utils';
  import { formatDuration } from '~/lib/voice/wav';
  import VoiceWaveform from '~/components/voice/VoiceWaveform.svelte';
  import { insertTranscript, type TextSelection } from '~/lib/voice/insert_transcript';
  import { VoiceInput } from '~/components/voice/voice_input.svelte';

  /** How a take ends: its text goes into the field, or is sent as a message straight away. */
  type VoiceFinish = 'insert' | 'send';

  /**
   * Message field: Enter sends, Shift+Enter adds a line, Stop while the agent replies.
   * The mic records speech and transcribes it. While recording, the mic button puts the text in
   * the field at the caret; send (or Enter) sends the message with it.
   */
  let {
    onsend,
    onqueue,
    onstop,
    busy,
    placeholder = 'Message the agent…',
    toolbar,
    autofocus = false
  }: {
    onsend: (text: string) => void;
    /**
     * Called instead of `onsend` while busy, so the message waits for the in-flight reply.
     * Absent: the composer locks while busy (e.g. the new-chat screen).
     */
    onqueue?: (text: string) => void;
    onstop?: () => void;
    busy: boolean;
    placeholder?: string;
    /** Left side of the bottom bar (e.g. the model picker). */
    toolbar?: Snippet;
    autofocus?: boolean;
  } = $props();

  let text = $state('');
  let textarea = $state<HTMLTextAreaElement | null>(null);
  const can_queue = $derived(busy && onqueue !== undefined);
  const can_send = $derived(text.trim().length > 0 && (!busy || can_queue));

  /** Whether the message went out (the field is only cleared when it did). */
  const submit = () => {
    const value = text.trim();
    if (value.length === 0) return false;
    if (can_queue) onqueue?.(value);
    else {
      if (busy) return false;
      onsend(value);
    }
    text = '';
    return true;
  };

  /** Put a queued message back into the composer for editing. */
  export function setText(value: string) {
    text = value;
    textarea?.focus();
  }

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
  <!-- Focus ring on focus-within, not the group's default focus-visible: after the autofocus,
       Chrome only flips :focus-visible on at the first keypress, so the ring popped in mid-typing. -->
  <InputGroup.Root
    class="rounded-2xl bg-card shadow-sm transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-card"
  >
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
