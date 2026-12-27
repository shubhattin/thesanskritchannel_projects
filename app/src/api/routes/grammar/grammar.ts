import { Effect } from 'effect';
import { t, protectedAdminProcedure } from '~/api/trpc_init';
import grammar_PROMPT from './grammar_prompt.md?raw';
import { z } from 'zod';
import { generateText, streamText, type ModelMessage } from 'ai';
import { format_string_text } from '~/tools/kry';
import { AiProvider, GATEWAY_PROVIDER_OPTIONS } from '~/effect/ai';
import {
  GEMINI_2_5_FLASH,
  GEMINI_3_8_FLASH,
  GPT_4_1,
  GPT_4_1_MINI,
  GPT_4_1_NANO,
  GPT_5,
  GPT_5_MINI,
  GPT_5_NANO
} from '~/lib/ai/gateway_models';
import { runTrpcEffect } from '~/effect/app_runtime.server';

const MODELS_LIST = [
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4.1-nano',
  'gpt-5',
  'gpt-5-mini',
  'gpt-5-nano',
  'gemini-2.5-flash',
  'gemini-3.8-flash'
] as const;

/** Short names (shared with `routes/(auth)/grammar/grammar_data.ts`) → Vercel AI Gateway IDs. */
const MODEL_IDS = {
  'gpt-4.1': GPT_4_1,
  'gpt-4.1-mini': GPT_4_1_MINI,
  'gpt-4.1-nano': GPT_4_1_NANO,
  'gpt-5': GPT_5,
  'gpt-5-mini': GPT_5_MINI,
  'gpt-5-nano': GPT_5_NANO,
  'gemini-2.5-flash': GEMINI_2_5_FLASH,
  'gemini-3.8-flash': GEMINI_3_8_FLASH
} as const satisfies Record<(typeof MODELS_LIST)[number], string>;

export const get_grammar_analysis_input_schema = z.object({
  shloka: z.string(),
  lang: z.string(),
  model: z.enum(MODELS_LIST)
});

const get_messages = (shloka: string, lang: string) => {
  return [
    { role: 'system', content: format_string_text(grammar_PROMPT, { lang }) },
    { role: 'user', content: `Word Meaning Language: ${lang}\n\n${shloka}` }
  ] satisfies ModelMessage[];
};

const resolveGrammarModel = (model: keyof typeof MODEL_IDS) =>
  Effect.gen(function* () {
    const ai = yield* AiProvider.clients;
    return ai.gatewayModel(MODEL_IDS[model]);
  });

/** Gateway prompt caching for all; low reasoning for the GPT-5 family (reasoning models). */
const grammarCallOptions = (model: keyof typeof MODEL_IDS) => ({
  providerOptions: GATEWAY_PROVIDER_OPTIONS,
  reasoning: model.startsWith('gpt-5') ? ('low' as const) : undefined
});

const get_grammar_analysis_text = (shloka: string, lang: string, model: keyof typeof MODEL_IDS) =>
  Effect.gen(function* () {
    const languageModel = yield* resolveGrammarModel(model);
    return yield* Effect.promise(async () => {
      const response = await generateText({
        model: languageModel,
        messages: get_messages(shloka, lang),
        ...grammarCallOptions(model)
      });
      return response.text;
    });
  });

/** Domain Effect — run only at a HTTP/tRPC boundary. */
export const get_grammar_analysis_text_stream = (
  shloka: string,
  lang: string,
  model: keyof typeof MODEL_IDS
) =>
  Effect.gen(function* () {
    const languageModel = yield* resolveGrammarModel(model);
    return yield* Effect.promise(() =>
      Promise.resolve(
        streamText({
          model: languageModel,
          messages: get_messages(shloka, lang),
          ...grammarCallOptions(model)
        })
      )
    );
  });

const grammar_analysis_route = protectedAdminProcedure
  .input(get_grammar_analysis_input_schema)
  .query(({ input }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        const time = new Date();
        const out = yield* get_grammar_analysis_text(input.shloka, input.lang, input.model);
        return {
          text: out,
          time_ms: new Date().getTime() - time.getTime()
        };
      })
    )
  );

export const grammar_router = t.router({
  grammar_analysis: grammar_analysis_route
});
