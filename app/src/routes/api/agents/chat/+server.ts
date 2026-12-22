import { error } from '@sveltejs/kit';
import type { Config } from '@sveltejs/adapter-vercel';
import { consumeStream, createIdGenerator, convertToModelMessages, validateUIMessages } from 'ai';
import { Effect } from 'effect';
import { z } from 'zod';
import type { RequestHandler } from './$types';
import { protected_admin_route_check } from '~/api/api_init';
import { agent_model_id_schema } from '~/agents/models';
import {
  AGENT_DATA_SCHEMAS,
  dataPartConverter,
  normalizeAttachmentParts
} from '~/agents/data_parts';
import {
  collectImageKeys,
  countChatImages,
  messageImageAttachments,
  validateMessageImages
} from '~/agents/image_attachments';
import {
  acceptMessageImages,
  deleteAgentImagesQuietly,
  loadImageBytes
} from '~/agents/server/chat_images';
import {
  findAgentChat,
  isChatStopRequested,
  loadAgentMessages,
  requestChatStop,
  saveAgentMessages,
  setChatStreaming
} from '~/agents/server/chat_store';
import { generateChatTitle } from '~/agents/server/chat_title';
import { withHistoryCacheBreakpoint } from '~/agents/server/chat_messages';
import { createAgent } from '~/agents/server/create_agent';
import { createReplyMeter } from '~/agents/server/cost';
import {
  messageTextAttachments,
  totalChatAttachmentChars,
  validateMessageAttachments
} from '~/agents/text_attachments';
import type { AgentUIMessage } from '~/agents/ui_message';
import { enqueueBackground } from '~/effect/background';
import { BadRequestError } from '~/effect/errors';
import { getAppRuntime, runRouteEffect, runServerEffect } from '~/effect/app_runtime.server';

/** Long agent turns (many tool calls) need more than the default function duration. */
export const config: Config = { maxDuration: 300 };

const body_schema = z.object({
  id: z.string().min(1).max(64),
  /** Only the new user message; history is loaded from the database. */
  message: z.object({ id: z.string().min(1), role: z.literal('user') }).passthrough(),
  model: agent_model_id_schema
});

const generateMessageId = createIdGenerator({ prefix: 'msg', size: 16 });

const firstText = (message: AgentUIMessage) => {
  const text = message.parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join(' ')
    .trim();
  if (text) return text;
  // A message of attached files / images only: title the chat from their names.
  const names = [...messageTextAttachments(message), ...messageImageAttachments(message)].map(
    (file) => file.name
  );
  return names.length > 0 ? `Attached ${names.join(', ')}` : '';
};

/**
 * Wait until the chat's in-flight turn is saved: a stopped reply still landing, or a step that
 * ended mid-stream. Otherwise its late save would drop the turn that follows.
 */
const waitForSavedTurn = Effect.fn('agents.wait_for_saved_turn')(function* (
  chatId: string,
  userId: string
) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const chat = yield* findAgentChat(chatId, userId);
    if (!chat.streaming) return chat;
    yield* Effect.sleep('250 millis');
  }
  return yield* Effect.fail(
    BadRequestError.make({
      message: 'The previous reply is still being saved, try again in a moment'
    })
  );
});

/** The chat once any in-flight turn is saved; a new message stops that turn first. */
const chatForTurn = Effect.fn('agents.chat_for_turn')(function* (chatId: string, userId: string) {
  const chat = yield* findAgentChat(chatId, userId);
  if (!chat.streaming) return chat;
  // Send now, or Stop then send: the new message replaces whatever is still replying.
  yield* requestChatStop(chatId, userId);
  return yield* waitForSavedTurn(chatId, userId);
});

const STOP_POLL_MS = 1_000;

/**
 * Aborts the reply when an explicit Stop is recorded for the chat. The request may be served by
 * another instance than the Stop, so this polls the database rather than listening in memory.
 */
function watchForStop(chatId: string, controller: AbortController) {
  const runtime = getAppRuntime();
  const timer = setInterval(() => {
    void runtime
      .runPromise(isChatStopRequested(chatId))
      .then((stop) => {
        if (stop) controller.abort();
      })
      .catch(() => undefined);
  }, STOP_POLL_MS);
  const clear = () => clearInterval(timer);
  controller.signal.addEventListener('abort', clear, { once: true });
  return clear;
}

export const POST: RequestHandler = async ({ request, url }) => {
  // JSON + cookie auth: reject cross-site posts outright.
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) throw error(403, 'Cross-site request rejected');

  const user = await runServerEffect(protected_admin_route_check(request.headers));
  if (!user) throw error(401, 'UNAUTHORIZED');

  const parsed = body_schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });
  const { id, model } = parsed.data;
  const runtime = getAppRuntime();

  return runRouteEffect(
    Effect.gen(function* () {
      const chat = yield* chatForTurn(id, user.id);
      const previous = yield* loadAgentMessages(id);
      const { agent, tools } = yield* createAgent(model);

      // A retry resends a message that may already be stored: replay history up to it.
      const resent = previous.findIndex((message) => message.id === parsed.data.message.id);
      const history = resent === -1 ? previous : previous.slice(0, resent);

      const validated = yield* Effect.tryPromise({
        try: () =>
          validateUIMessages<AgentUIMessage>({
            messages: [...history, parsed.data.message],
            tools,
            dataSchemas: AGENT_DATA_SCHEMAS
          }),
        catch: () => BadRequestError.make({ message: 'Invalid message' })
      });

      // Attached text files: allowed type, not binary, within the per-message and chat-wide caps.
      const incoming = normalizeAttachmentParts(validated.at(-1)!);
      const attachmentError = validateMessageAttachments(
        messageTextAttachments(incoming),
        totalChatAttachmentChars(history)
      );
      if (attachmentError) {
        return yield* Effect.fail(BadRequestError.make({ message: attachmentError }));
      }
      // Attached images: within the per-message and chat-wide counts, valid keys, and each one
      // still in S3 and uploaded by this admin. Then they are sent: no longer pending expiry.
      const images = messageImageAttachments(incoming);
      const imageError = validateMessageImages(images, countChatImages(history));
      if (imageError) {
        return yield* Effect.fail(BadRequestError.make({ message: imageError }));
      }
      yield* acceptMessageImages(images, user.id);
      const messages = [...validated.slice(0, -1), incoming];
      // The model reads every image in the conversation from its bytes (same bytes every turn,
      // so the prompt cache holds); conversion below is sync, so fetch them first.
      const imageBytes = yield* loadImageBytes(collectImageKeys(messages));
      // An image just checked in S3 that still can't be read is a passing failure: refuse the
      // turn (Retry works) rather than tell the model the image is gone.
      const unread = images.find((image) => !imageBytes.has(image.key));
      if (unread) {
        return yield* Effect.fail(
          BadRequestError.make({ message: `Couldn't read “${unread.name}” — try again.` })
        );
      }

      // Title the chat in parallel with the first reply.
      const newMessage = messages.at(-1)!;
      const titlePromise =
        !chat.title && history.length === 0
          ? runtime.runPromise(generateChatTitle(firstText(newMessage)))
          : null;

      const meter = createReplyMeter(model, undefined);

      yield* setChatStreaming(id, true);
      const stop = new AbortController();
      const stopWatching = watchForStop(id, stop);
      const result = yield* Effect.promise(async () =>
        agent.stream({
          prompt: withHistoryCacheBreakpoint(
            await convertToModelMessages<AgentUIMessage>(messages, {
              tools,
              convertDataPart: dataPartConverter(imageBytes)
            })
          ),
          abortSignal: stop.signal
        })
      ).pipe(
        Effect.onError(() => {
          stopWatching();
          return Effect.ignore(setChatStreaming(id, false));
        })
      );

      return result.toUIMessageStreamResponse<AgentUIMessage>({
        originalMessages: messages,
        generateMessageId,
        // Keep generating (and saving) even if the admin closes the tab mid-reply.
        consumeSseStream: ({ stream }) =>
          runtime.runSync(enqueueBackground(() => consumeStream({ stream }))),
        // Actual cost and tokens, emitted after every step.
        messageMetadata: ({ part }) => meter(part),
        onEnd: async ({ messages: finished }) => {
          try {
            const title = titlePromise ? await titlePromise : undefined;
            await runtime.runPromise(
              saveAgentMessages({ chatId: id, messages: finished, model, title })
            );
          } catch (cause) {
            // The chat was deleted mid-reply: its stored images went with it, but this message's
            // were already marked sent (so they never expire) and are referenced nowhere now.
            const gone = await runtime.runPromise(
              findAgentChat(id, user.id).pipe(
                Effect.as(false),
                Effect.catchTag('NotFoundError', () => Effect.succeed(true)),
                // Can't tell (e.g. the database is down): keep the images.
                Effect.catch(() => Effect.succeed(false))
              )
            );
            if (gone && images.length > 0) {
              await runtime.runPromise(deleteAgentImagesQuietly(images.map((image) => image.key)));
            }
            throw cause;
          } finally {
            stopWatching();
            await runtime.runPromise(setChatStreaming(id, false));
          }
        },
        onError: (cause) => {
          stopWatching();
          void runtime.runPromise(setChatStreaming(id, false));
          return cause instanceof Error ? cause.message : 'The agent failed to reply.';
        }
      });
    }),
    { onSuccess: (response) => response }
  );
};
