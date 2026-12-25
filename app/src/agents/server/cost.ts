import type { LanguageModelUsage, ProviderMetadata, TextStreamPart, ToolSet } from 'ai';
import { z } from 'zod';
import { AGENT_MODELS, type AgentModelId } from '~/agents/models';
import type { AgentMessageMetadata } from '~/agents/ui_message';
import {
  CLAUDE_OPUS_5_5,
  CLAUDE_SONNET_5_5,
  GEMINI_4_NEON,
  GPT_5_2,
  GPT_6_1_SOL,
  GPT_6_3_ASTRA,
  GPT_6_LUNA
} from '~/lib/ai/gateway_models';

/** A finite USD amount, sent as a number or a numeric string (the Gateway sends `"0.000632"`). */
const usd = z
  .union([z.number(), z.string().trim().min(1)])
  .transform(Number)
  .pipe(z.number().finite());

const gateway_cost_schema = z.object({ gateway: z.object({ cost: usd }) });
const openrouter_cost_schema = z.object({
  openrouter: z.object({ usage: z.object({ cost: usd }) })
});

/** USD per 1M tokens. */
type TokenRates = { input: number; cacheRead: number; cacheWrite?: number; output: number };

/**
 * List prices on Vercel AI Gateway, by gateway model ID, for when a provider reports no cost.
 * Base tier only (OpenAI models cost more past 272K input tokens).
 */
const MODEL_TOKEN_RATES = new Map<string, TokenRates>([
  [GPT_6_LUNA, { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 }],
  [GPT_6_1_SOL, { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 }],
  [GPT_6_3_ASTRA, { input: 8, cacheRead: 0.4, cacheWrite: 10, output: 40 }],
  [GPT_5_2, { input: 1.75, cacheRead: 0.175, output: 14 }],
  [GEMINI_4_NEON, { input: 3, cacheRead: 0.15, output: 15 }],
  [CLAUDE_SONNET_5_5, { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 }],
  [CLAUDE_OPUS_5_5, { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 }]
]);

/**
 * The rates for a model ID: the gateway ID itself, or a direct provider's bare ID, with `.` and
 * `-` treated alike (`claude-sonnet-5-5` → `anthropic/claude-sonnet-5.5`).
 */
const bareKey = (modelId: string) => (modelId.split('/').at(-1) ?? modelId).replaceAll('.', '-');
const RATES_BY_BARE_ID = new Map([...MODEL_TOKEN_RATES].map(([id, rates]) => [bareKey(id), rates]));
const ratesFor = (modelId: string) =>
  MODEL_TOKEN_RATES.get(modelId) ?? RATES_BY_BARE_ID.get(bareKey(modelId));

export type CostUsage = Pick<LanguageModelUsage, 'inputTokens' | 'outputTokens'> & {
  inputTokenDetails?: Partial<LanguageModelUsage['inputTokenDetails']>;
};

/** Tokens × list price: uncached input, cache reads, cache writes and output priced separately. */
export function estimateTokenCost(modelId: string, usage: CostUsage): number {
  const rates = ratesFor(modelId);
  if (!rates) return 0;
  const cacheRead = usage.inputTokenDetails?.cacheReadTokens ?? 0;
  const cacheWrite = usage.inputTokenDetails?.cacheWriteTokens ?? 0;
  const uncached =
    usage.inputTokenDetails?.noCacheTokens ??
    Math.max(0, (usage.inputTokens ?? 0) - cacheRead - cacheWrite);
  const output = usage.outputTokens ?? 0;
  return (
    (uncached * rates.input +
      cacheRead * rates.cacheRead +
      cacheWrite * (rates.cacheWrite ?? rates.input) +
      output * rates.output) /
    1_000_000
  );
}

/**
 * What one model call cost, in USD. The provider's own figure first, cache discounts included:
 * Vercel AI Gateway (`gateway.cost`), else OpenRouter (`openrouter.usage.cost`), so switching
 * providers keeps working. Else tokens × list price when the model and usage are known; else 0.
 */
export function extractStepCost(
  metadata: ProviderMetadata | undefined,
  modelId?: string,
  usage?: CostUsage
): number {
  const gateway = gateway_cost_schema.safeParse(metadata);
  if (gateway.success) return gateway.data.gateway.cost;
  const openrouter = openrouter_cost_schema.safeParse(metadata);
  if (openrouter.success) return openrouter.data.openrouter.usage.cost;
  return modelId && usage ? estimateTokenCost(modelId, usage) : 0;
}

type Usage = NonNullable<AgentMessageMetadata['usage']>;

const addUsage = (a: Usage | undefined, b: Usage): Usage => ({
  inputTokens: (a?.inputTokens ?? 0) + (b.inputTokens ?? 0),
  outputTokens: (a?.outputTokens ?? 0) + (b.outputTokens ?? 0),
  cachedInputTokens: (a?.cachedInputTokens ?? 0) + (b.cachedInputTokens ?? 0),
  reasoningTokens: (a?.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0)
});

const searchCost = z.object({ cost: z.number() });

/**
 * Running cost and token totals of one reply, for `messageMetadata`. Totals are emitted after
 * every step, so a cancelled reply still records what it cost.
 */
export function createReplyMeter(model: AgentModelId, base: AgentMessageMetadata | undefined) {
  const providerModelId = AGENT_MODELS[model].providerModelId;
  let cost = base?.cost ?? 0;
  let usage = base?.usage;
  return (part: TextStreamPart<ToolSet>): AgentMessageMetadata | undefined => {
    if (part.type === 'start') return { model };
    if (part.type === 'tool-result' && part.toolName === 'web_search') {
      const parsed = searchCost.safeParse(part.output);
      if (parsed.success) cost += parsed.data.cost;
      return undefined;
    }
    if (part.type === 'finish-step') {
      cost += extractStepCost(part.providerMetadata, providerModelId, part.usage);
      usage = addUsage(usage, {
        inputTokens: part.usage.inputTokens,
        outputTokens: part.usage.outputTokens,
        cachedInputTokens: part.usage.inputTokenDetails?.cacheReadTokens,
        reasoningTokens: part.usage.outputTokenDetails?.reasoningTokens
      });
      return { model, cost, usage };
    }
    if (part.type === 'finish') return { model, cost, usage };
    return undefined;
  };
}
