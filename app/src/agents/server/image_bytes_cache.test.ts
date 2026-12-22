import { describe, expect, it } from 'vitest';
import { ImageBytesCache } from './image_bytes_cache';

const bytes = (size: number) => new Uint8Array(size);

describe('ImageBytesCache', () => {
  it('evicts the least recently used entries past the byte cap', () => {
    const cache = new ImageBytesCache(10);
    cache.set('a', bytes(4));
    cache.set('b', bytes(4));
    expect(cache.get('a')).toBeDefined(); // a is now the most recent
    cache.set('c', bytes(4));
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBeDefined();
    expect(cache.get('c')).toBeDefined();
    expect(cache.totalBytes).toBe(8);
  });

  it('skips entries larger than the cap and replaces existing keys', () => {
    const cache = new ImageBytesCache(10);
    cache.set('big', bytes(11));
    expect(cache.size).toBe(0);
    cache.set('a', bytes(3));
    cache.set('a', bytes(5));
    expect(cache.totalBytes).toBe(5);
    cache.delete('a');
    expect(cache.size).toBe(0);
    expect(cache.totalBytes).toBe(0);
  });
});
