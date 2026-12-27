import { Effect, Redacted, Schedule } from 'effect';
import OpenAI from 'openai';
import { createOpenAI, type OpenAIImageModelGenerationOptions } from '@ai-sdk/openai';
import {
  createGateway,
  gateway as defaultGateway,
  generateImage,
  generateText,
  Output,
  type GatewayModelId,
  type LanguageModel
} from 'ai';
import type { ZodType } from 'zod';
import {
  GATEWAY_PROVIDER_OPTIONS,
  type AiClients,
  type GatewayProvider,
  type ReasoningEffort
} from './ai';
import type { AppConfigValue } from './config';
import { AiProviderError } from './errors';

const tryAi = <A>(operation: string, provider: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => AiProviderError.make({ operation, provider, cause })
  }).pipe(Effect.annotateLogs({ category: 'ai', operation, provider }));

/** Retry transient AI failures (network/rate-limit). Fixed attempts; no schema-invalid retries at this layer.
 *  `Schedule.recurs(2)` → 1 initial attempt + 2 retries = 3 total tries. */
export const aiRetryPolicy = Schedule.recurs(2);

/** `AiProvider`'s clients. Loaded by its layer on first use, so the AI SDKs stay out of cold starts. */
export const makeAiClients = (config: AppConfigValue): AiClients => {
  const openaiKey = Redacted.value(config.openaiApiKey);
  const openaiSdk = new OpenAI({ apiKey: openaiKey });
  const openai = createOpenAI({ apiKey: openaiKey });
  // An explicit key for local / non-Vercel runs; otherwise the default gateway, which reads
  // AI_GATEWAY_API_KEY or, deployed on Vercel, authenticates through OIDC.
  const gateway: GatewayProvider = config.aiGatewayApiKey
    ? createGateway({ apiKey: Redacted.value(config.aiGatewayApiKey) })
    : defaultGateway;

  return {
    gatewayModel: (modelId: GatewayModelId) => gateway(modelId),
    gateway,
    openaiModel: (modelId: string) => openai(modelId),
    openaiSdk,
    generateObject: <T>(input: {
      operation: string;
      provider: 'gateway' | 'openai';
      model: LanguageModel;
      instructions: string;
      prompt: string;
      schema: ZodType<T>;
      reasoning?: ReasoningEffort;
    }) =>
      tryAi(input.operation, input.provider, async () => {
        const response = await generateText({
          model: input.model,
          instructions: input.instructions,
          prompt: input.prompt,
          output: Output.object({ schema: input.schema }),
          reasoning: input.reasoning,
          providerOptions: input.provider === 'gateway' ? GATEWAY_PROVIDER_OPTIONS : undefined
        });
        if (!response.output) {
          throw new Error(`Empty AI output for operation: ${input.operation}`);
        }
        return response.output;
      }).pipe(Effect.retry(aiRetryPolicy)),

    generateImageBase64: (input) =>
      tryAi('generateImage', 'openai', async () => {
        const generated = await generateImage({
          model: openai.image(input.modelId),
          prompt: input.prompt,
          size: input.size,
          providerOptions: {
            openai: {
              quality: input.quality ?? 'medium'
            } satisfies OpenAIImageModelGenerationOptions
          }
        });
        return generated.image.base64;
      }).pipe(Effect.retry(aiRetryPolicy))
  };
};
