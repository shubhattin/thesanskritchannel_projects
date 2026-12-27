import { Effect } from 'effect';
import type { LanguageModel } from 'ai';
import type { ai_text_models_type } from './ai_types';
import { AiProvider, GATEWAY_PROVIDER_OPTIONS } from '~/effect/ai';
import { GEMINI_4_NEON, GPT_5_2, GPT_6_3_ASTRA, GPT_6_LUNA } from '~/lib/ai/gateway_models';

export const OPENAI_IMAGE_MODELS = {
  'gpt-image-1': 'gpt-image-1',
  'gpt-image-2': 'gpt-image-2',
  default: 'gpt-image-2'
} as const;

/** Text model short names → Vercel AI Gateway model IDs. */
export const TEXT_MODEL_IDS = {
  'gpt-5.2': GPT_5_2,
  'gpt-6-luna': GPT_6_LUNA,
  'gpt-6.3-astra': GPT_6_3_ASTRA,
  'gemini-4-neon': GEMINI_4_NEON
} as const satisfies Record<ai_text_models_type, string>;

/** Resolve a text model on Vercel AI Gateway via AiProvider (no $env). */
export const resolveTextModel = (
  model: ai_text_models_type
): Effect.Effect<LanguageModel, never, AiProvider> =>
  Effect.gen(function* () {
    const ai = yield* AiProvider.clients;
    return ai.gatewayModel(TEXT_MODEL_IDS[model]);
  });

/** Low reasoning plus the gateway's automatic prompt caching. */
export const LOW_REASONING_CONFIG = {
  reasoning: 'low',
  providerOptions: GATEWAY_PROVIDER_OPTIONS
} as const;

/** Per-model call settings, spread into `generateText` / `streamText`. */
export const text_model_custom_options = {
  'gpt-5.2': LOW_REASONING_CONFIG,
  'gpt-6-luna': LOW_REASONING_CONFIG,
  'gpt-6.3-astra': LOW_REASONING_CONFIG,
  'gemini-4-neon': LOW_REASONING_CONFIG
} as const satisfies Record<ai_text_models_type, typeof LOW_REASONING_CONFIG>;
