import { generateText, isStepCount, tool, type LanguageModel, type Tool } from 'ai';
import { z } from 'zod';
import { extractStepCost } from '~/agents/server/cost';
import type { WebSearchInput, WebSearchOutput } from '~/agents/ui_message';
import { GATEWAY_PROVIDER_OPTIONS, type GatewayProvider } from '~/effect/ai';

/** Search, read the results, answer: the search model gets a few steps at most. */
const MAX_SEARCH_STEPS = 3;

/** What `parallel_search` returns on success (its error shape has no `results`). */
const parallel_search_output_schema = z.object({
  results: z.array(z.object({ url: z.string().min(1), title: z.string().nullish() }))
});

type SearchSource = WebSearchOutput['sources'][number];

export const NO_SEARCH_SUMMARY =
  'No web search was performed or it failed; do not treat this as sourced.';

/** Whether any step got `parallel_search` results back (not just an error). */
export function searchSucceeded(toolResults: ReadonlyArray<{ toolName: string; output: unknown }>) {
  return toolResults.some(
    (result) =>
      result.toolName === 'parallel_search' &&
      parallel_search_output_schema.safeParse(result.output).success
  );
}

/** The URL sources of a search, from `result.sources` and from `parallel_search` results. */
export function collectSearchSources(
  sources: ReadonlyArray<{ sourceType: string; url?: string; title?: string }>,
  toolResults: ReadonlyArray<{ toolName: string; output: unknown }>
): SearchSource[] {
  const seen = new Set<string>();
  const out: SearchSource[] = [];
  const add = (url: string, title?: string | null) => {
    if (seen.has(url)) return;
    seen.add(url);
    out.push(title ? { url, title } : { url });
  };
  for (const source of sources) {
    if (source.sourceType === 'url' && source.url) add(source.url, source.title);
  }
  for (const result of toolResults) {
    if (result.toolName !== 'parallel_search') continue;
    const parsed = parallel_search_output_schema.safeParse(result.output);
    if (parsed.success) for (const item of parsed.data.results) add(item.url, item.title);
  }
  return out;
}

/**
 * Web search for the agent, whatever its model: the utility model searches through Vercel AI
 * Gateway's Parallel search tool and returns a summary with sources, plus what the search
 * cost (every step summed) so the chat total includes it.
 */
export function createWebSearchTool(
  searchModel: LanguageModel,
  searchModelId: string,
  gateway: GatewayProvider
): Tool<WebSearchInput, WebSearchOutput> {
  return tool({
    description:
      'Search the web. Returns a factual summary of what was found, with source URLs. Ask a specific question.',
    inputSchema: z.object({
      query: z.string().describe('What to look up, as a specific question or search query')
    }),
    execute: async ({ query }, { abortSignal }) => {
      const result = await generateText({
        model: searchModel,
        instructions:
          'Search the web and report what you find: key facts, names and dates, concisely, in Markdown. Note disagreements between sources. Do not speculate beyond the sources.',
        prompt: query,
        tools: { parallel_search: gateway.tools.parallelSearch({ mode: 'fast', maxResults: 6 }) },
        stopWhen: isStepCount(MAX_SEARCH_STEPS),
        reasoning: 'low',
        providerOptions: GATEWAY_PROVIDER_OPTIONS,
        abortSignal
      });
      const toolResults = result.steps.flatMap((step) => step.toolResults);
      const cost = result.steps.reduce(
        (sum, step) => sum + extractStepCost(step.providerMetadata, searchModelId, step.usage),
        0
      );
      // An answer without a search would be the model's memory passed off as web findings.
      if (!searchSucceeded(toolResults)) return { summary: NO_SEARCH_SUMMARY, sources: [], cost };
      return {
        summary: result.text,
        sources: collectSearchSources(result.sources, toolResults),
        cost
      };
    }
  });
}
