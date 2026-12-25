import type { TextStreamPart, ToolSet } from 'ai';
import { describe, expect, it } from 'vitest';
import { createReplyMeter, estimateTokenCost, extractStepCost } from './cost';

// SAFETY: test stream parts carry only the fields the meter reads.
const part = (value: Record<string, unknown>) => value as unknown as TextStreamPart<ToolSet>;

const step = (cost: number, input: number, cached: number, output: number) =>
  part({
    type: 'finish-step',
    providerMetadata: { gateway: { cost: String(cost) } },
    usage: {
      inputTokens: input,
      outputTokens: output,
      inputTokenDetails: { cacheReadTokens: cached },
      outputTokenDetails: { reasoningTokens: 0 }
    }
  });

const USAGE = {
  inputTokens: 1_000_000,
  outputTokens: 100_000,
  inputTokenDetails: { noCacheTokens: 200_000, cacheReadTokens: 800_000, cacheWriteTokens: 0 }
};

describe('extractStepCost', () => {
  it('reads the Gateway cost, sent as a numeric string', () => {
    expect(extractStepCost({ gateway: { cost: '0.0002685' } })).toBe(0.0002685);
    expect(extractStepCost({ gateway: { cost: ' 0.000632 ' } })).toBe(0.000632);
  });

  it('reads the Gateway cost sent as a number', () => {
    expect(extractStepCost({ gateway: { cost: 0.0123 } })).toBe(0.0123);
  });

  it('prefers the reported cost over the token estimate', () => {
    expect(extractStepCost({ gateway: { cost: '0.5' } }, 'openai/gpt-6-luna', USAGE)).toBe(0.5);
  });

  it('falls back to the OpenRouter cost', () => {
    expect(extractStepCost({ openrouter: { usage: { cost: 0.0123 } } })).toBe(0.0123);
    expect(
      extractStepCost({ gateway: { cost: 'n/a' }, openrouter: { usage: { cost: 0.2 } } })
    ).toBe(0.2);
  });

  it('falls back to tokens × list price when no cost is reported', () => {
    // gpt-6-luna: 200K × $0.10 + 800K × $0.01 + 100K × $0.50 per 1M = 0.02 + 0.008 + 0.05
    expect(
      extractStepCost({ openai: { responseId: 'x' } }, 'openai/gpt-6-luna', USAGE)
    ).toBeCloseTo(0.078);
    expect(extractStepCost({ gateway: { cost: '' } }, 'openai/gpt-6-luna', USAGE)).toBeCloseTo(
      0.078
    );
  });

  it('is 0 when nothing is known', () => {
    expect(extractStepCost({ openai: { responseId: 'x' } })).toBe(0);
    expect(extractStepCost(undefined)).toBe(0);
    expect(extractStepCost(undefined, 'unknown/model', USAGE)).toBe(0);
  });
});

describe('estimateTokenCost', () => {
  it("matches direct providers' bare IDs, dots and dashes alike", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0 };
    expect(estimateTokenCost('claude-sonnet-5-5', usage)).toBeCloseTo(2);
    expect(estimateTokenCost('claude-sonnet-5.5', usage)).toBeCloseTo(2);
    expect(estimateTokenCost('gpt-6.3-astra', usage)).toBeCloseTo(8);
    expect(estimateTokenCost('gpt-6-3-astra', usage)).toBeCloseTo(8);
  });

  it('prices cache writes and derives uncached input when not reported', () => {
    // claude-opus-5.5: (1M − 600K − 100K) × $4 + 600K × $0.20 + 100K × $5 + 10K × $20 per 1M
    const cost = estimateTokenCost('anthropic/claude-opus-5.5', {
      inputTokens: 1_000_000,
      outputTokens: 10_000,
      inputTokenDetails: { cacheReadTokens: 600_000, cacheWriteTokens: 100_000 }
    });
    expect(cost).toBeCloseTo(1.2 + 0.12 + 0.5 + 0.2);
  });
});

describe('createReplyMeter', () => {
  it('adds up steps and web searches', () => {
    const meter = createReplyMeter('gpt-6-luna', undefined);
    expect(meter(part({ type: 'start' }))).toEqual({ model: 'gpt-6-luna' });
    meter(step(0.01, 1000, 800, 50));
    meter(
      part({
        type: 'tool-result',
        toolName: 'web_search',
        output: { summary: '', sources: [], cost: 0.02 }
      })
    );
    const last = meter(step(0.005, 1200, 1000, 80));
    expect(last?.cost).toBeCloseTo(0.035);
    expect(last?.usage).toMatchObject({
      inputTokens: 2200,
      cachedInputTokens: 1800,
      outputTokens: 130
    });
  });

  it('continues from what a resumed reply already counted', () => {
    const meter = createReplyMeter('claude-opus-5.5', {
      model: 'claude-opus-5.5',
      cost: 0.1,
      usage: { inputTokens: 5000, outputTokens: 400, cachedInputTokens: 4000, reasoningTokens: 100 }
    });
    const result = meter(step(0.02, 6000, 5500, 300));
    expect(result?.cost).toBeCloseTo(0.12);
    expect(result?.usage).toMatchObject({
      inputTokens: 11000,
      cachedInputTokens: 9500,
      outputTokens: 700,
      reasoningTokens: 100
    });
  });
});
