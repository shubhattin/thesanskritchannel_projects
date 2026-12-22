import { describe, expect, it } from 'vitest';
import { buildAgentImageKey } from '~/utils/s3/agent_image_key';
import {
  IMAGE_MAX_EDGE,
  IMAGE_MAX_PIXELS,
  MAX_CHAT_IMAGE_ATTACHMENTS,
  MAX_IMAGE_ATTACHMENTS,
  collectImageKeys,
  countChatImages,
  fitImageSize,
  isAcceptedImageFile,
  isAgentImageKey,
  isImageFile,
  nextPastedImageName,
  removedImageKeys,
  sniffImageType,
  validateMessageImages
} from './image_attachments';
import type { AgentUIMessage, ImageAttachmentData } from './ui_message';

const key = (id: string, ext = 'webp') => `003_projects_portal/agent_chat_images/${id}.${ext}`;

const image = (id: string, overrides: Partial<ImageAttachmentData> = {}): ImageAttachmentData => ({
  id,
  key: key(`${id}-abcdefghijk`),
  name: `${id}.webp`,
  mediaType: 'image/webp',
  size: 1000,
  width: 100,
  height: 100,
  ...overrides
});

const message = (id: string, images: ImageAttachmentData[], text = 'hi'): AgentUIMessage => ({
  id,
  role: 'user',
  parts: [
    ...images.map((data) => ({ type: 'data-image_attachment' as const, data })),
    { type: 'text', text }
  ]
});

describe('fitImageSize', () => {
  it('never upscales', () => {
    expect(fitImageSize(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitImageSize(1, 1)).toEqual({ width: 1, height: 1 });
  });

  it('fits the long edge', () => {
    const fitted = fitImageSize(4000, 500);
    expect(fitted.width).toBe(IMAGE_MAX_EDGE);
    expect(fitted.height).toBe(196);
  });

  it('fits the pixel budget, keeping the aspect ratio', () => {
    const fitted = fitImageSize(4032, 3024);
    expect(fitted.width * fitted.height).toBeLessThanOrEqual(IMAGE_MAX_PIXELS);
    expect(Math.max(fitted.width, fitted.height)).toBeLessThanOrEqual(IMAGE_MAX_EDGE);
    expect(fitted.width / fitted.height).toBeCloseTo(4 / 3, 2);
    expect(fitted).toEqual({ width: 1238, height: 928 });
  });

  it('keeps a square under both limits', () => {
    const fitted = fitImageSize(3000, 3000);
    expect(fitted.width).toBe(fitted.height);
    expect(fitted.width * fitted.height).toBeLessThanOrEqual(IMAGE_MAX_PIXELS);
  });

  it('keeps extreme strips at least 1px', () => {
    expect(fitImageSize(100_000, 2)).toEqual({ width: IMAGE_MAX_EDGE, height: 1 });
  });
});

describe('agent image keys', () => {
  it('builds keys that validate', () => {
    const webp = buildAgentImageKey('image/webp');
    expect(webp).toMatch(/^003_projects_portal\/agent_chat_images\/[A-Za-z0-9_-]{21}\.webp$/);
    expect(isAgentImageKey(webp)).toBe(true);
    expect(isAgentImageKey(buildAgentImageKey('image/jpeg'))).toBe(true);
    expect(buildAgentImageKey('image/jpeg', 'V1StGXR8_Z5jdHi6B-myT')).toBe(
      key('V1StGXR8_Z5jdHi6B-myT', 'jpg')
    );
  });

  it('rejects other prefixes, extensions, traversal and short ids', () => {
    expect(isAgentImageKey(key('abcdefghij', 'png'))).toBe(false);
    expect(isAgentImageKey(key('short'))).toBe(false);
    expect(isAgentImageKey(key('../../etc/passwd'))).toBe(false);
    expect(isAgentImageKey(key('a'.repeat(65)))).toBe(false);
    expect(isAgentImageKey('002_krida/agent_chat_images/abcdefghij.webp')).toBe(false);
    expect(
      isAgentImageKey('003_projects_portal/shlOkAni_texts/image_assets/1::orphan:u.webp')
    ).toBe(false);
    expect(isAgentImageKey(`${key('abcdefghij')}\n`)).toBe(false);
  });
});

describe('sniffImageType', () => {
  const bytes = (...values: number[]) => new Uint8Array(values);

  it('detects WebP and JPEG by magic bytes', () => {
    const webp = new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ');
    expect(sniffImageType(webp)).toBe('image/webp');
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0, 0x00))).toBe('image/jpeg');
  });

  it('rejects everything else', () => {
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBeNull(); // PNG
    expect(sniffImageType(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(
      sniffImageType(new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WAVEfmt '))
    ).toBeNull();
    expect(sniffImageType(new TextEncoder().encode('<svg xmlns='))).toBeNull();
    expect(sniffImageType(bytes(0xff, 0xd8))).toBeNull();
    expect(sniffImageType(bytes())).toBeNull();
  });
});

describe('image accept rules', () => {
  it('takes PNG / JPEG / WebP / GIF (and HEIC / AVIF where decodable)', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/heic']) {
      expect(isAcceptedImageFile({ name: 'x', type })).toBe(true);
    }
    expect(isAcceptedImageFile({ name: 'IMG_1.HEIC', type: '' })).toBe(true);
    expect(isAcceptedImageFile({ name: 'logo.svg', type: 'image/svg+xml' })).toBe(false);
    expect(isAcceptedImageFile({ name: 'notes.txt', type: 'text/plain' })).toBe(false);
  });

  it('routes any image to the image path (which explains unsupported ones)', () => {
    expect(isImageFile({ name: 'logo.svg', type: 'image/svg+xml' })).toBe(true);
    expect(isImageFile({ name: 'scan.png', type: '' })).toBe(true);
    expect(isImageFile({ name: 'data.csv', type: 'text/csv' })).toBe(false);
  });
});

describe('message images', () => {
  it('collects each key once, in order, and counts images', () => {
    const a = image('a');
    const b = image('b');
    const messages = [message('1', [a, b]), message('2', [a]), message('3', [])];
    expect(collectImageKeys(messages)).toEqual([a.key, b.key]);
    expect(countChatImages(messages)).toBe(3);
  });

  it('lists the keys no remaining message uses', () => {
    const a = image('a');
    const b = image('b');
    const c = image('c');
    const before = [message('1', [a]), message('2', [b, c])];
    // Message 2 edited: it keeps c, drops b; message 1 is unchanged.
    expect(removedImageKeys(before, [message('1', [a]), message('2', [c])])).toEqual([b.key]);
    expect(removedImageKeys(before, before)).toEqual([]);
    expect(removedImageKeys(before, [])).toEqual([a.key, b.key, c.key]);
  });

  it('validates per-message and chat-wide counts', () => {
    const four = ['a', 'b', 'c', 'd'].map((id) => image(id));
    expect(validateMessageImages(four, 0)).toBeNull();
    expect(validateMessageImages([...four, image('e')], 0)).toContain(
      `at most ${MAX_IMAGE_ATTACHMENTS}`
    );
    expect(validateMessageImages(four, MAX_CHAT_IMAGE_ATTACHMENTS - 4)).toBeNull();
    expect(validateMessageImages(four, MAX_CHAT_IMAGE_ATTACHMENTS - 3)).toContain(
      `at most ${MAX_CHAT_IMAGE_ATTACHMENTS}`
    );
  });

  it('rejects bad keys, mismatched extensions and duplicates', () => {
    expect(validateMessageImages([image('a', { key: 'elsewhere/a.webp' })])).toContain(
      'not a valid uploaded image'
    );
    expect(
      validateMessageImages([image('a', { mediaType: 'image/jpeg' })]) // key ends in .webp
    ).toContain('not a valid uploaded image');
    const a = image('a');
    expect(validateMessageImages([a, { ...a, id: 'a2' }])).toContain('attached twice');
  });
});

describe('nextPastedImageName', () => {
  it('numbers pasted images without collisions', () => {
    expect(nextPastedImageName([])).toBe('pasted-image-1.webp');
    expect(nextPastedImageName(['pasted-image-1.webp', 'photo.jpg'])).toBe('pasted-image-2.webp');
    expect(nextPastedImageName(['pasted-image-1.jpg'])).toBe('pasted-image-2.webp');
  });
});
