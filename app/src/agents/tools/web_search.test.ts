import { describe, expect, it } from 'vitest';
import { collectSearchSources, searchSucceeded } from './web_search';

describe('collectSearchSources', () => {
  it('merges URL sources and parallel_search results, without duplicates', () => {
    const sources = collectSearchSources(
      [
        { sourceType: 'url', url: 'https://a.example', title: 'A' },
        { sourceType: 'document', title: 'Doc' }
      ],
      [
        {
          toolName: 'parallel_search',
          output: {
            search_id: 's1',
            results: [
              { url: 'https://a.example', title: 'A again', excerpts: [] },
              { url: 'https://b.example', title: null, excerpts: ['…'] },
              { url: 'https://c.example', title: 'C', publish_date: '2026-12-01', excerpts: [] }
            ]
          }
        }
      ]
    );
    expect(sources).toEqual([
      { url: 'https://a.example', title: 'A' },
      { url: 'https://b.example' },
      { url: 'https://c.example', title: 'C' }
    ]);
  });

  it('skips search errors and other tools', () => {
    expect(
      collectSearchSources(
        [],
        [
          { toolName: 'parallel_search', output: { error: 'timeout', message: 'slow' } },
          { toolName: 'other', output: { results: [{ url: 'https://x.example' }] } }
        ]
      )
    ).toEqual([]);
  });
});

describe('searchSucceeded', () => {
  it('needs a parallel_search result, not an error or another tool', () => {
    expect(searchSucceeded([])).toBe(false);
    expect(
      searchSucceeded([{ toolName: 'parallel_search', output: { error: 'timeout', message: 'x' } }])
    ).toBe(false);
    expect(searchSucceeded([{ toolName: 'other', output: { results: [] } }])).toBe(false);
    expect(
      searchSucceeded([{ toolName: 'parallel_search', output: { search_id: 's', results: [] } }])
    ).toBe(true);
  });
});
