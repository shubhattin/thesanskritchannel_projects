import { Effect } from 'effect';
import { experimental_transcribe, NoTranscriptGeneratedError } from 'ai';
import { AiProvider, type GatewayProvider } from '~/effect/ai';
import { AiProviderError } from '~/effect/errors';
import { GEMINI_3_5_TRANSCRIBE, GEMINI_TRANSCRIBE_1 } from '~/lib/ai/gateway_models';

/** Tried in order: Gemini Transcribe 1 first, Gemini 3.5 Transcribe when it fails. */
export const TRANSCRIBE_MODELS = [GEMINI_TRANSCRIBE_1, GEMINI_3_5_TRANSCRIBE] as const;

/** Uploads above this are refused (Vercel caps request bodies at 4.5 MB). */
export const MAX_TRANSCRIBE_BYTES = 4 * 1024 * 1024;

const transcribeWith = (gateway: GatewayProvider, model: string, audio: Uint8Array) =>
  Effect.tryPromise({
    try: async () => {
      try {
        const { text } = await experimental_transcribe({
          model: gateway.transcriptionModel(model),
          audio,
          abortSignal: AbortSignal.timeout(60_000)
        });
        return text.trim();
      } catch (error) {
        // Silence: nothing was said, so there is nothing to retry with the other model.
        if (NoTranscriptGeneratedError.isInstance(error)) return '';
        throw error;
      }
    },
    catch: (cause) =>
      AiProviderError.make({ operation: 'transcribeAudio', provider: 'gateway', cause })
  }).pipe(Effect.annotateLogs({ category: 'ai', operation: 'transcribeAudio', model }));

/** Speech → text for the agent chat's voice input (a WAV recorded in the browser). */
export const transcribeAudio = Effect.fn('agents.transcribe_audio')(function* (audio: Blob) {
  const { gateway } = yield* AiProvider.clients;
  const bytes = new Uint8Array(yield* Effect.promise(() => audio.arrayBuffer()));
  const [primary, fallback] = TRANSCRIBE_MODELS;
  const text = yield* transcribeWith(gateway, primary, bytes).pipe(
    Effect.catch((error) =>
      Effect.logWarning('Primary transcription model failed, falling back', error).pipe(
        Effect.andThen(transcribeWith(gateway, fallback, bytes))
      )
    )
  );
  return { text };
});
