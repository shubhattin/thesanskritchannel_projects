import { Context, Effect, Layer, Redacted } from 'effect';
import type OpenAI from 'openai';
import type { createGateway, GatewayModelId, LanguageModel } from 'ai';
import type { ZodType } from 'zod';
import { AppConfig } from './config';
import type { AiProviderError } from './errors';

/** Vercel AI Gateway provider: language, transcription models and gateway tools. */
export type GatewayProvider = ReturnType<typeof createGateway>;

/** Reasoning effort, as the AI SDK's call-level `reasoning` option takes it. */
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * Request-level gateway options for every text call: automatic prompt caching, which the Gateway
 * applies per provider (cache breakpoints for Anthropic, prefix caching for OpenAI and Google).
 */
export const GATEWAY_PROVIDER_OPTIONS = { gateway: { caching: 'auto' } } as const;

export type AiClients = {
  /** Any text model on Vercel AI Gateway, by its gateway ID (`~/lib/ai/gateway_models`). */
  readonly gatewayModel: (modelId: GatewayModelId) => LanguageModel;
  /** The gateway itself, for its transcription models and provider-executed tools. */
  readonly gateway: GatewayProvider;
  /** Direct OpenAI (Responses API) model. */
  readonly openaiModel: (modelId: string) => LanguageModel;
  readonly generateObject: <T>(input: {
    operation: string;
    provider: 'gateway' | 'openai';
    model: LanguageModel;
    instructions: string;
    prompt: string;
    schema: ZodType<T>;
    reasoning?: ReasoningEffort;
  }) => Effect.Effect<T, AiProviderError>;
  readonly generateImageBase64: (input: {
    prompt: string;
    modelId: string;
    size: `${number}x${number}`;
    quality?: 'low' | 'medium' | 'high';
  }) => Effect.Effect<string, AiProviderError>;
  readonly openaiSdk: OpenAI;
};

/**
 * The AI SDKs are imported on first use, not with the runtime: every page load builds the runtime,
 * few requests call a model. Get the clients with `yield* AiProvider.clients`.
 */
export class AiProvider extends Context.Service<
  AiProvider,
  {
    readonly clients: Effect.Effect<AiClients>;
  }
>()('AiProvider') {
  static readonly Live = Layer.effect(AiProvider)(
    Effect.gen(function* () {
      const config = yield* AppConfig;
      let clients: Promise<AiClients> | undefined;
      const load = () =>
        (clients ??= import('./ai_clients').then(({ makeAiClients }) => makeAiClients(config)));
      return { clients: Effect.promise(load) };
    })
  );

  static readonly clients = Effect.flatMap(AiProvider, (provider) => provider.clients);
}

/** OpenAI SDK for the Batch API, imported on first use: `yield* OpenAiBatchClient.client`. */
export class OpenAiBatchClient extends Context.Service<
  OpenAiBatchClient,
  {
    readonly client: Effect.Effect<OpenAI>;
  }
>()('OpenAiBatchClient') {
  static readonly Live = Layer.effect(OpenAiBatchClient)(
    Effect.gen(function* () {
      const config = yield* AppConfig;
      let client: Promise<OpenAI> | undefined;
      const load = () =>
        (client ??= import('openai').then(
          ({ default: OpenAI }) => new OpenAI({ apiKey: Redacted.value(config.openaiApiKey) })
        ));
      return { client: Effect.promise(load) };
    })
  );

  static readonly client = Effect.flatMap(OpenAiBatchClient, (batch) => batch.client);
}
