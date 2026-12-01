import { afterAll, describe, expect, it, vi } from 'vitest';
import { transliterate_wasm } from 'lipilekhika';

describe('transliterate_server', () => {
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('falls back to WASM transliteration when the native binary is missing', async () => {
    // Mirrors the Vercel bundle, where lipilekhika's `.node` files are not traced.
    // Must be set before anything loads the native binding (lipilekhika caches it).
    vi.stubEnv('LIPILEKHIKA_NATIVE_LIBRARY_PATH', '/nonexistent/lipilekhika.node');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { transliterate_server } = await import('./lipi.server');

    const result = await transliterate_server(['रामः', 'नमः'], 'Devanagari', 'Telugu');
    expect(result).toEqual(await transliterate_wasm(['रामः', 'नमः'], 'Devanagari', 'Telugu'));
    expect(result).toEqual(['రామః', 'నమః']);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]?.[0]).toContain('WASM');
    warn.mockRestore();
  });
});
