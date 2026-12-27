/**
 * Text model names and defaults, without the Zod route schemas of `./ai_types`: client state on
 * every page imports these, so keep this module dependency-free.
 */

/** Short names; each maps to a Vercel AI Gateway model ID in `./providers` (TEXT_MODEL_IDS). */
export const AI_TEXT_MODELS = ['gpt-5.2', 'gpt-6-luna', 'gpt-6.3-astra', 'gemini-4-neon'] as const;
export type ai_text_models_type = (typeof AI_TEXT_MODELS)[number];

/**
 * Default model for translation work, single and batch, run at low reasoning (client-safe).
 * Must stay an OpenAI model: batch translation sends it to the OpenAI Batch API.
 */
export const DEFAULT_TEXT_AI_MODEL: ai_text_models_type = 'gpt-6.3-astra';
