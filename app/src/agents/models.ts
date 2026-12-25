import { z } from 'zod';
// Relative on purpose: `site/` compiles this file too and maps `~/lib` to its own `src/lib`.
import {
  CLAUDE_OPUS_5_5,
  CLAUDE_SONNET_5_5,
  GPT_6_1_SOL,
  GPT_6_LUNA
} from '../lib/ai/gateway_models';

/**
 * Models the admin agent can run, all through Vercel AI Gateway: one provider, and every reply
 * reports the actual cost charged (cache discounts included), which the chat adds up.
 * `providerModelId` is the Vercel AI Gateway model ID.
 */
export const AGENT_MODEL_IDS = [
  'gpt-6-luna',
  'gpt-6.1-sol',
  'claude-sonnet-5.5',
  'claude-opus-5.5'
] as const;

export type AgentModelId = (typeof AGENT_MODEL_IDS)[number];

export const AGENT_MODELS = {
  'gpt-6-luna': {
    label: 'GPT-6 Luna',
    hint: 'Fast and cheap — everyday questions',
    providerModelId: GPT_6_LUNA
  },
  'gpt-6.1-sol': {
    label: 'GPT-6.1 Sol',
    hint: 'Stronger reasoning — harder questions',
    providerModelId: GPT_6_1_SOL
  },
  'claude-sonnet-5.5': {
    label: 'Claude Sonnet 5.5',
    hint: 'Strong writer — summaries and explanations',
    providerModelId: CLAUDE_SONNET_5_5
  },
  'claude-opus-5.5': {
    label: 'Claude Opus 5.5',
    hint: 'Best quality — heavier analysis',
    providerModelId: CLAUDE_OPUS_5_5
  }
} as const satisfies Record<AgentModelId, { label: string; hint: string; providerModelId: string }>;

export const agent_model_id_schema = z.enum(AGENT_MODEL_IDS);

/** Model a new chat starts with. */
export const AGENT_DEFAULT_MODEL = 'gpt-6-luna' satisfies AgentModelId;

/** Cheap model for chores: chat titles, web search summaries. */
export const AGENT_UTILITY_MODEL = 'gpt-6-luna' satisfies AgentModelId;
