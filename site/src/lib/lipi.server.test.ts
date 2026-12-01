import { afterAll, describe, expect, it, vi } from 'vitest';
import { transliterate } from 'lipilekhika';

describe('transliterate_server', () => {
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('falls back to JS transliteration when the native binary is missing', async () => {
    // Mirrors the Vercel bundle, where lipilekhika's `.node` files are not traced
    vi.stubEnv('LIPILEKHIKA_NATIVE_LIBRARY_PATH', '/nonexistent/lipilekhika.node');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { transliterate_server } = await import('./lipi.server');

    const expected = await transliterate(['रामः', 'नमः'], 'Devanagari', 'Telugu');
    await expect(transliterate_server(['रामः', 'नमः'], 'Devanagari', 'Telugu')).resolves.toEqual(
      expected
    );
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
