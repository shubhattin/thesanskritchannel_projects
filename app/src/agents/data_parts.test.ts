import { convertToModelMessages, validateUIMessages } from 'ai';
import { describe, expect, it } from 'vitest';
import { AGENT_DATA_SCHEMAS, dataPartConverter, normalizeAttachmentParts } from './data_parts';
import type { AgentUIMessage, ImageAttachmentData, TextAttachmentData } from './ui_message';

const attachment: TextAttachmentData = {
  id: 'att-1',
  name: 'shlokas.csv',
  media_type: 'text/csv',
  content: 'path,text\n1:1,धर्मक्षेत्रे कुरुक्षेत्रे',
  size: 60,
  source: 'file'
};

const userMessage = (data: TextAttachmentData = attachment): AgentUIMessage => ({
  id: 'msg-1',
  role: 'user',
  parts: [
    { type: 'data-text_attachment', data },
    { type: 'text', text: 'Find these in the texts' }
  ]
});

const toModel = (messages: AgentUIMessage[], imageBytes?: ReadonlyMap<string, Uint8Array>) =>
  convertToModelMessages<AgentUIMessage>(messages, {
    convertDataPart: dataPartConverter(imageBytes)
  });

const image: ImageAttachmentData = {
  id: 'img-1',
  key: '003_projects_portal/agent_chat_images/V1StGXR8_Z5jdHi6B-myT.webp',
  name: 'manuscript.webp',
  mediaType: 'image/webp',
  size: 4,
  width: 1200,
  height: 900
};

const imageBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]);

const imageMessage = (data: ImageAttachmentData = image): AgentUIMessage => ({
  id: 'msg-2',
  role: 'user',
  parts: [
    { type: 'data-text_attachment', data: attachment },
    { type: 'data-image_attachment', data },
    { type: 'text', text: 'Read this page' }
  ]
});

describe('agent data parts', () => {
  it('validates attachment parts against the data schemas', async () => {
    await expect(
      validateUIMessages<AgentUIMessage>({
        messages: [userMessage()],
        dataSchemas: AGENT_DATA_SCHEMAS
      })
    ).resolves.toHaveLength(1);

    const bad = userMessage();
    bad.parts[0] = {
      type: 'data-text_attachment',
      // @ts-expect-error -- a malformed client payload
      data: { id: 'att-1', name: 'x.txt' }
    };
    await expect(
      validateUIMessages<AgentUIMessage>({ messages: [bad], dataSchemas: AGENT_DATA_SCHEMAS })
    ).rejects.toThrow('Type validation failed');
  });

  it('renders the attachment before the text, byte-identical across turns (stored JSON round-trip)', async () => {
    const first = await toModel([userMessage()]);
    expect(first).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: '<attached_file name="shlokas.csv" media_type="text/csv" chars="39">\npath,text\n1:1,धर्मक्षेत्रे कुरुक्षेत्रे\n</attached_file>'
          },
          { type: 'text', text: 'Find these in the texts' }
        ]
      }
    ]);

    // History comes back from the jsonb column: the same prompt bytes every turn.
    const stored: AgentUIMessage = JSON.parse(JSON.stringify(userMessage()));
    expect(JSON.stringify(await toModel([stored]))).toBe(JSON.stringify(first));
  });

  it('drops client-sent extra fields from attachment data', () => {
    const with_extra = { ...attachment, extra: 'junk' };
    const message = userMessage(with_extra);
    expect(normalizeAttachmentParts(message)).toEqual(userMessage());
  });

  it('validates image parts against the data schemas', async () => {
    await expect(
      validateUIMessages<AgentUIMessage>({
        messages: [imageMessage()],
        dataSchemas: AGENT_DATA_SCHEMAS
      })
    ).resolves.toHaveLength(1);

    for (const data of [
      { ...image, key: '003_projects_portal/shlOkAni_texts/image_assets/x.webp' },
      { ...image, mediaType: 'image/png' },
      { ...image, width: 4000 },
      { ...image, size: 5 * 1024 * 1024 }
    ]) {
      await expect(
        validateUIMessages<AgentUIMessage>({
          // @ts-expect-error -- a malformed client payload
          messages: [imageMessage(data)],
          dataSchemas: AGENT_DATA_SCHEMAS
        })
      ).rejects.toThrow('Type validation failed');
    }
  });

  it('turns an image into a file part with its bytes, in part order, stable across turns', async () => {
    const bytes = new Map([[image.key, imageBytes]]);
    const first = await toModel([imageMessage()], bytes);
    expect(first).toHaveLength(1);
    const content = first[0]!.content;
    expect(Array.isArray(content) && content.map((part) => part.type)).toEqual([
      'text',
      'file',
      'text'
    ]);
    expect(Array.isArray(content) && content[1]).toMatchObject({
      type: 'file',
      mediaType: 'image/webp',
      data: imageBytes
    });

    const stored: AgentUIMessage = JSON.parse(JSON.stringify(imageMessage()));
    expect(await toModel([stored], new Map([[image.key, new Uint8Array(imageBytes)]]))).toEqual(
      first
    );
  });

  it('notes an image whose bytes are gone instead of sending it', async () => {
    const [message] = await toModel([imageMessage()]);
    const content = message!.content;
    expect(Array.isArray(content) && content[1]).toEqual({
      type: 'text',
      text: '(Image "manuscript.webp" is no longer available.)'
    });
  });

  it('drops client-sent extra fields from image data', () => {
    const with_extra = { ...image, url: 'https://example.com' };
    const message = imageMessage(with_extra);
    expect(normalizeAttachmentParts(message)).toEqual(imageMessage());
  });
});
