import { describe, expect, it } from 'vitest';
import type { TextAttachmentData } from '~/agents/ui_message';
import { composerMessageLabel, textMessage, toUserParts } from './composer_message';
import { MessageQueue } from './message_queue';

const msg = textMessage;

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
    const item = queue.enqueue({ text: 'check these', attachments });
    attachments.length = 0;
    expect(item.attachments).toEqual([file]);
    expect(queue.shift()?.attachments[0]?.name).toBe('list.txt');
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

  it('puts attachments before the text and skips empty text', () => {
    expect(toUserParts({ text: 'hi', attachments: [file] })).toEqual([
      { type: 'data-text_attachment', data: file },
      { type: 'text', text: 'hi' }
    ]);
    expect(toUserParts({ text: '  ', attachments: [file] })).toEqual([
      { type: 'data-text_attachment', data: file }
    ]);
  });

  it('labels a message with its attached file names', () => {
    expect(composerMessageLabel(msg('plain'))).toBe('plain');
    expect(composerMessageLabel({ text: 'see', attachments: [file] })).toBe(
      'see (pasted-text.txt)'
    );
    expect(composerMessageLabel({ text: '', attachments: [file] })).toBe('pasted-text.txt');
  });
});
