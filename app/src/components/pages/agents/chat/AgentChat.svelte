<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Chat } from '@ai-sdk/svelte';
  import { DefaultChatTransport } from 'ai';
  import { useQueryClient } from '@tanstack/svelte-query';
  import type { inferRouterOutputs } from '@trpc/server';
  import AlertCircle from '@lucide/svelte/icons/circle-alert';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import LibraryBig from '@lucide/svelte/icons/library-big';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import { Button } from '$lib/components/ui/button';
  import { useTRPC, useTRPCClient } from '~/api/client';
  import type { Router } from '~/api/trpc_router';
  import type { AgentModelId } from '~/agents/models';
  import { messageTextAttachments, totalChatAttachmentChars } from '~/agents/text_attachments';
  import { countChatImages, messageImageAttachments } from '~/agents/image_attachments';
  import type { AgentUIMessage } from '~/agents/ui_message';
  import { AGENT_SUGGESTIONS } from '../agent_meta';
  import { takePendingMessage } from '../pending_message';
  import MobileHistoryButton from '../sidebar/MobileHistoryButton.svelte';
  import AssistantMessage from './AssistantMessage.svelte';
  import ChatComposer from './ChatComposer.svelte';
  import ChatCost from './ChatCost.svelte';
  import ContextDialog from './ContextDialog.svelte';
  import ModelPicker from './ModelPicker.svelte';
  import QueuedMessages from './QueuedMessages.svelte';
  import ThinkingLine from './ThinkingLine.svelte';
  import ImageAttachmentChips from '../attachments/ImageAttachmentChips.svelte';
  import TextAttachmentChips from '../attachments/TextAttachmentChips.svelte';
  import {
    hasComposerContent,
    textMessage,
    toUserParts,
    type ComposerMessage
  } from './composer_message';
  import { MessageQueue, type QueuedMessage } from './message_queue';
  import { messageText } from './message_parts';

  export type AgentChatData = inferRouterOutputs<Router>['agents']['get_chat'];

  /** Mounted once per chat id (keyed by the page), so the initial data seeds the chat. */
  let { data }: { data: AgentChatData } = $props();

  const trpc = useTRPC();
  const trpc_client = useTRPCClient();
  const query_client = useQueryClient();

  // svelte-ignore state_referenced_locally
  const chat_id = data.chat.id;
  // svelte-ignore state_referenced_locally
  let model = $state<AgentModelId>(data.chat.model);
  let context_open = $state(false);

  const refresh_sidebar = () =>
    void query_client.invalidateQueries({ queryKey: trpc.agents.list_chats.queryKey() });

  const chat = new Chat<AgentUIMessage>({
    id: chat_id,
    // svelte-ignore state_referenced_locally
    messages: data.messages,
    transport: new DefaultChatTransport<AgentUIMessage>({
      api: '/api/agents/chat',
      // Only the new message (plus the per-request model): history is loaded server-side.
      prepareSendMessagesRequest: ({ id, messages, body }) => ({
        body: { ...body, id, message: messages.at(-1) }
      })
    }),
    onFinish: () => {
      refresh_sidebar();
      // Title + streaming flag land with the save; pick up the fresh chat state.
      void query_client.invalidateQueries({
        queryKey: trpc.agents.get_chat.queryKey({ id: chat_id })
      });
      // The title is saved as the stream closes; pick it up a moment later too.
      setTimeout(refresh_sidebar, 1_500);
    }
  });

  const busy = $derived(chat.status === 'submitted' || chat.status === 'streaming');
  const last_message = $derived(chat.messages.at(-1));

  /** Set once this view sends: from then on the local conversation wins over refetches. */
  let sent_locally = false;

  /**
   * Messages typed while a reply streams. Per chat: this view mounts once per chat id
   * (keyed by the page), so switching chats mounts a fresh queue and unmount drops it.
   */
  // A `$state` array, not `$state(new MessageQueue())`: Svelte doesn't proxy class instances.
  const queue_items = $state<QueuedMessage[]>([]);
  const queue = new MessageQueue(queue_items);
  /** The user stopped a run: the queue waits for an explicit send. Cleared on any send. */
  let user_stopped = $state(false);
  /** Attached text in the chat so far, queued messages included (the chat-wide cap). */
  const chat_attachment_chars = $derived(
    totalChatAttachmentChars(chat.messages) +
      queue.items.reduce(
        (sum, item) =>
          sum + item.attachments.reduce((total, file) => total + file.content.length, 0),
        0
      )
  );
  /** Images in the chat so far, queued messages included (the chat-wide cap). */
  const chat_image_count = $derived(
    countChatImages(chat.messages) + queue.items.reduce((sum, item) => sum + item.images.length, 0)
  );
  let composer = $state<{ setMessage: (message: ComposerMessage) => void } | null>(null);

  const send = (message: ComposerMessage) => {
    sent_locally = true;
    user_stopped = false;
    void chat.sendMessage({ parts: toUserParts(message) }, { body: { model } });
    follow_bottom_after_render();
  };

  const enqueue = (message: ComposerMessage) => {
    queue.enqueue(message);
  };

  const stop = () => {
    user_stopped = true;
    // Tell the server to abort the reply for real: the local stop alone leaves it
    // generating (and saving) in the background, where it could drop the next turn.
    void trpc_client.agents.stop_reply.mutate({ id: chat_id }).catch(() => undefined);
    void chat.stop();
  };

  /** Stop the in-flight reply and send this queued message immediately. */
  const send_now = (item: QueuedMessage) => {
    const pending = queue.items.find((queued) => queued.id === item.id);
    if (!pending) return;
    queue.remove(pending.id);
    // Suppress the auto-send while the abort lands; send() below re-arms it.
    user_stopped = true;
    sent_locally = true;
    stick_to_bottom = true;
    void (async () => {
      void trpc_client.agents.stop_reply.mutate({ id: chat_id }).catch(() => undefined);
      await chat.stop();
      send(pending);
    })();
  };

  const edit_queued = (item: QueuedMessage) => {
    if (!composer) return;
    queue.remove(item.id);
    composer.setMessage(item);
  };

  // When a run finishes normally, send the next queued message. Not after an error
  // (status is 'error' then, and the queue waits for the user's Retry or send) and not
  // after the user pressed Stop (user_stopped). The transition guard also makes the
  // shift+send atomic: the effect re-runs on the queue change but status is no longer
  // freshly 'ready', so it can't send twice. No client tools exist in this chat, so a
  // 'ready' status means no continuation is pending — multi-step server tool calls keep
  // the status at 'submitted'/'streaming' throughout.
  let prev_status = chat.status;
  $effect(() => {
    const status = chat.status;
    const just_finished = prev_status !== 'ready' && status === 'ready';
    prev_status = status;
    if (!just_finished) return;
    if (queue.size === 0 || user_stopped || chat.error) return;
    const next = queue.shift();
    if (next) send(next);
  });

  onMount(() => {
    const pending = takePendingMessage(chat_id);
    if (pending && hasComposerContent(pending)) {
      send(pending);
    }
  });

  // A reply generated elsewhere (background stream, another tab) lands in the DB while this view
  // is idle: adopt it so refresh / back-navigation shows the finished turn.
  $effect(() => {
    if (
      !busy &&
      !sent_locally &&
      !data.chat.streaming &&
      data.messages.length > chat.messages.length
    ) {
      chat.messages = data.messages;
    }
  });

  // Warn before dropping an in-flight reply with a reload or tab close.
  $effect(() => {
    if (!busy) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  });

  // Follow the reply while the admin is at the bottom; stop following once they scroll up.
  const SCROLL_KEYS = new Set(['ArrowUp', 'Home', 'PageUp', ' ']);
  let viewport = $state<HTMLDivElement | null>(null);
  let content = $state<HTMLDivElement | null>(null);
  let stick_to_bottom = $state(true);
  let auto_scrolling = false;
  let auto_scroll_timer: ReturnType<typeof setTimeout> | null = null;
  let last_scroll_top = 0;

  const clear_auto_scrolling = () => {
    auto_scrolling = false;
    if (auto_scroll_timer !== null) {
      clearTimeout(auto_scroll_timer);
      auto_scroll_timer = null;
    }
  };

  const mark_auto_scrolling = (ms: number) => {
    clear_auto_scrolling();
    auto_scrolling = true;
    auto_scroll_timer = setTimeout(() => {
      auto_scrolling = false;
      auto_scroll_timer = null;
    }, ms);
  };

  const scroll_to_bottom = (behavior: ScrollBehavior = 'auto') => {
    stick_to_bottom = true;
    if (!viewport) return;
    mark_auto_scrolling(behavior === 'smooth' ? 600 : 120);
    viewport.scrollTo({ top: viewport.scrollHeight, behavior });
    last_scroll_top = viewport.scrollTop;
  };

  const follow_bottom_after_render = () => {
    stick_to_bottom = true;
    void tick().then(() => {
      if (stick_to_bottom) scroll_to_bottom('auto');
    });
  };

  const can_scroll = () => viewport !== null && viewport.scrollHeight - viewport.clientHeight > 8;

  const detach_on_user_scroll_up = () => {
    clear_auto_scrolling();
    if (can_scroll() && viewport && viewport.scrollTop > 0) {
      stick_to_bottom = false;
    }
  };

  $effect(() => {
    if (!viewport || !content) return;
    const el = viewport;
    const on_wheel = (event: WheelEvent) => {
      if (event.deltaY < 0) detach_on_user_scroll_up();
    };
    const on_touch_start = () => clear_auto_scrolling();
    const on_key_down = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) detach_on_user_scroll_up();
    };
    el.addEventListener('wheel', on_wheel, { passive: true });
    el.addEventListener('touchstart', on_touch_start, { passive: true });
    el.addEventListener('keydown', on_key_down);
    const observer = new ResizeObserver(() => {
      if (!can_scroll()) {
        stick_to_bottom = true;
      } else if (stick_to_bottom) {
        scroll_to_bottom('auto');
      }
    });
    observer.observe(content);
    observer.observe(el);
    return () => {
      el.removeEventListener('wheel', on_wheel);
      el.removeEventListener('touchstart', on_touch_start);
      el.removeEventListener('keydown', on_key_down);
      observer.disconnect();
      clear_auto_scrolling();
    };
  });
</script>

<div class="flex h-full min-h-0 flex-col">
  <header class="flex items-center gap-2 border-b border-border/70 px-3 py-2">
    <MobileHistoryButton />
    <div class="min-w-0 flex-1">
      <h1 class="truncate text-sm font-semibold text-foreground">
        {data.chat.title || 'New chat'}
      </h1>
    </div>
    <ChatCost messages={chat.messages} />
    <Button variant="outline" size="sm" onclick={() => (context_open = true)}>
      <LibraryBig />
      Context
    </Button>
  </header>
  {#if !busy && data.chat.streaming}
    <p
      role="status"
      class="flex items-center justify-center gap-2 border-b border-border/70 px-3 py-1.5 text-xs text-muted-foreground"
    >
      <span class="size-1.5 animate-pulse rounded-full bg-primary"></span>
      Replying in the background — it will appear here when it lands.
    </p>
  {/if}

  <div class="relative min-h-0 flex-1">
    {#if chat.messages.length === 0 && !busy}
      <div
        class="mx-auto flex h-full max-w-2xl flex-col items-center justify-center gap-5 px-4 text-center"
      >
        <div class="flex flex-col gap-1">
          <p class="text-lg font-semibold">Admin agent</p>
          <p class="text-sm text-muted-foreground">
            Searches the texts and queries the database to answer your questions.
          </p>
        </div>
        <div class="flex flex-wrap justify-center gap-2">
          {#each AGENT_SUGGESTIONS as suggestion (suggestion)}
            <Button
              variant="outline"
              size="sm"
              class="h-auto rounded-full py-1.5 whitespace-normal"
              onclick={() => send(textMessage(suggestion))}
            >
              {suggestion}
            </Button>
          {/each}
        </div>
      </div>
    {:else}
      <div
        bind:this={viewport}
        class="h-full overflow-y-auto overscroll-contain"
        onscroll={() => {
          if (!viewport) return;
          const top = viewport.scrollTop;
          const gap = viewport.scrollHeight - top - viewport.clientHeight;
          const scrolled_up = top < last_scroll_top - 1;
          last_scroll_top = top;
          if (gap < 80) {
            stick_to_bottom = true;
          } else if (scrolled_up && !auto_scrolling) {
            stick_to_bottom = false;
          }
        }}
      >
        <div
          bind:this={content}
          aria-busy={busy}
          class="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6"
        >
          {#each chat.messages as message (message.id)}
            {#if message.role === 'user'}
              {@const attachments = messageTextAttachments(message)}
              {@const images = messageImageAttachments(message)}
              {@const text = messageText(message).trim()}
              <div class="flex flex-col items-end gap-1.5">
                {#if images.length > 0}
                  <ImageAttachmentChips
                    images={images.map((data) => ({
                      id: data.id,
                      name: data.name,
                      status: 'ready' as const,
                      data
                    }))}
                    size="md"
                    class="max-w-[85%] justify-end"
                  />
                {/if}
                {#if attachments.length > 0}
                  <TextAttachmentChips {attachments} class="max-w-[85%] justify-end" />
                {/if}
                {#if text.length > 0}
                  <div
                    class="max-w-[85%] rounded-2xl bg-muted px-3.5 py-2 text-sm whitespace-pre-wrap text-foreground"
                  >
                    {text}
                  </div>
                {/if}
              </div>
            {:else}
              <AssistantMessage {message} streaming={busy && message === last_message} />
            {/if}
          {/each}
          {#if chat.status === 'submitted' && last_message?.role === 'user'}
            <ThinkingLine />
          {/if}
          {#if chat.error && !busy}
            <div
              class="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            >
              <AlertCircle class="mt-0.5 size-4 shrink-0" />
              <div class="flex min-w-0 flex-1 flex-col gap-2">
                <p class="break-words">{chat.error.message || 'The agent failed to reply.'}</p>
                <Button
                  size="xs"
                  variant="outline"
                  class="self-start"
                  onclick={() => {
                    void chat.regenerate({ body: { model } });
                    follow_bottom_after_render();
                  }}
                >
                  <RotateCcw />
                  Retry
                </Button>
              </div>
            </div>
          {/if}
        </div>
      </div>
      {#if !stick_to_bottom}
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Scroll to bottom"
          class="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-sm"
          onclick={() => scroll_to_bottom('smooth')}
        >
          <ArrowDown />
        </Button>
      {/if}
    {/if}
  </div>

  <div class="mx-auto w-full max-w-3xl px-4 pb-4">
    <QueuedMessages
      items={queue.items}
      {busy}
      onedit={edit_queued}
      onsendnow={send_now}
      onremove={(item) => queue.remove(item.id)}
    />
    <ChatComposer
      bind:this={composer}
      {busy}
      onstop={stop}
      onsend={send}
      onqueue={enqueue}
      {chat_attachment_chars}
      {chat_image_count}
      placeholder="Ask about texts, translations, lekhas…"
      autofocus
    >
      {#snippet toolbar()}
        <ModelPicker bind:value={model} disabled={busy} />
      {/snippet}
    </ChatComposer>
  </div>
</div>

<ContextDialog bind:open={context_open} />
