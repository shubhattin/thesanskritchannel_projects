import { describe, expect, it } from 'vitest';
import type { ImageAttachmentData, TextAttachmentData } from '~/agents/ui_message';
import {
  composerMessageLabel,
  hasComposerContent,
  textMessage,
  toUserParts
} from './composer_message';
import { MessageQueue } from './message_queue';

const msg = textMessage;

const image: ImageAttachmentData = {
  id: 'img-1',
  key: '003_projects_portal/agent_chat_images/abcdefghij0123456789_.webp',
  name: 'page.webp',
  mediaType: 'image/webp',
  size: 1234,
  width: 800,
  height: 600
};

describe('MessageQueue', () => {
  it('starts empty', () => {
    const queue = new MessageQueue();
    expect(queue.size).toBe(0);
    expect(queue.shift()).toBeUndefined();
  });

  it('enqueues in order and shifts from the head', () => {
    const queue = new MessageQueue();
    queue.enqueue(msg('first'));
    queue.enqueue(msg('second'));
    expect(queue.size).toBe(2);
    expect(queue.shift()?.text).toBe('first');
    expect(queue.shift()?.text).toBe('second');
    expect(queue.size).toBe(0);
    expect(queue.shift()).toBeUndefined();
  });

  it('gives every item a unique id', () => {
    const queue = new MessageQueue();
    const a = queue.enqueue(msg('a'));
    const b = queue.enqueue(msg('b'));
    expect(a.id).not.toBe(b.id);
  });

  it('removes an item without touching the rest', () => {
    const queue = new MessageQueue();
    const a = queue.enqueue(msg('a'));
    queue.enqueue(msg('b'));
    queue.remove(a.id);
    expect(queue.size).toBe(1);
    expect(queue.shift()?.text).toBe('b');
  });

  it('ignores removing an unknown id', () => {
    const queue = new MessageQueue();
    queue.enqueue(msg('a'));
    queue.remove('missing');
    expect(queue.size).toBe(1);
  });

  it('clears everything', () => {
    const queue = new MessageQueue();
    queue.enqueue(msg('a'));
    queue.enqueue(msg('b'));
    queue.clear();
    expect(queue.size).toBe(0);
  });

  it('keeps attached files with the queued message (copied, not shared)', () => {
    const queue = new MessageQueue();
    const file: TextAttachmentData = {
      id: 'att-1',
      name: 'list.txt',
      media_type: 'text/plain',
      content: 'राम',
      size: 9,
      source: 'file'
    };
    const attachments = [file];
    const item = queue.enqueue({ text: 'check these', attachments, images: [] });
    attachments.length = 0;
    expect(item.attachments).toEqual([file]);
    expect(queue.shift()?.attachments[0]?.name).toBe('list.txt');
  });

  it('keeps attached images with the queued message (copied, not shared)', () => {
    const queue = new MessageQueue();
    const images = [image];
    const item = queue.enqueue({ text: '', attachments: [], images });
    images.length = 0;
    expect(item.images).toEqual([image]);
    expect(queue.shift()?.images[0]?.key).toBe(image.key);
  });
});

describe('composer messages', () => {
  const file: TextAttachmentData = {
    id: 'att-1',
    name: 'pasted-text.txt',
    media_type: 'text/plain',
    content: 'x',
    size: 1,
    source: 'paste'
  };

  it('puts attachments, then images, before the text and skips empty text', () => {
    expect(toUserParts({ text: 'hi', attachments: [file], images: [image] })).toEqual([
      { type: 'data-text_attachment', data: file },
      { type: 'data-image_attachment', data: image },
      { type: 'text', text: 'hi' }
    ]);
    expect(toUserParts({ text: '  ', attachments: [file], images: [] })).toEqual([
      { type: 'data-text_attachment', data: file }
    ]);
  });

  it('labels a message with its attached file and image names', () => {
    expect(composerMessageLabel(msg('plain'))).toBe('plain');
    expect(composerMessageLabel({ text: 'see', attachments: [file], images: [] })).toBe(
      'see (pasted-text.txt)'
    );
    expect(composerMessageLabel({ text: '', attachments: [file], images: [image] })).toBe(
      'pasted-text.txt, page.webp'
    );
  });

  it('counts an images-only message as content', () => {
    expect(hasComposerContent(msg('  '))).toBe(false);
    expect(hasComposerContent({ text: '', attachments: [], images: [image] })).toBe(true);
  });
});
