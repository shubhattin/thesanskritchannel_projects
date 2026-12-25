/**
 * Vercel AI Gateway model IDs, all in one place.
 *
 * Every `'provider/model' as const` string below is a Vercel AI Gateway model ID
 * (https://vercel.com/ai-gateway/models), handed to `gateway(...)` /
 * `gateway.transcriptionModel(...)` as is. Client-safe: no SDK imports, just strings.
 */

// Translation and image-prompt text models (`~/api/routes/ai`)
export const GPT_5_2 = 'openai/gpt-5.2' as const;
export const GPT_6_LUNA = 'openai/gpt-6-luna' as const;
export const GPT_6_3_ASTRA = 'openai/gpt-6.3-astra' as const;
export const GEMINI_4_NEON = 'google/gemini-4-neon' as const;

// Admin agent models (`~/agents/models`)
export const GPT_6_1_SOL = 'openai/gpt-6.1-sol' as const;
export const CLAUDE_SONNET_5_5 = 'anthropic/claude-sonnet-5.5' as const;
export const CLAUDE_OPUS_5_5 = 'anthropic/claude-opus-5.5' as const;

// Grammar analysis models (`~/api/routes/grammar`)
export const GPT_4_1 = 'openai/gpt-4.1' as const;
export const GPT_4_1_MINI = 'openai/gpt-4.1-mini' as const;
export const GPT_4_1_NANO = 'openai/gpt-4.1-nano' as const;
export const GPT_5 = 'openai/gpt-5' as const;
export const GPT_5_MINI = 'openai/gpt-5-mini' as const;
export const GPT_5_NANO = 'openai/gpt-5-nano' as const;
export const GEMINI_2_5_FLASH = 'google/gemini-2.5-flash' as const;
export const GEMINI_3_8_FLASH = 'google/gemini-3.8-flash' as const;

// Speech-to-text models (`~/agents/server/transcribe`)
export const GEMINI_TRANSCRIBE_1 = 'google/gemini-transcribe-1' as const;
export const GEMINI_3_5_TRANSCRIBE = 'google/gemini-3.5-transcribe' as const;
