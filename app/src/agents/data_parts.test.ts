import { convertToModelMessages, validateUIMessages } from 'ai';
import { describe, expect, it } from 'vitest';
import { AGENT_DATA_SCHEMAS, dataPartToModelText, normalizeAttachmentParts } from './data_parts';
import type { AgentUIMessage, TextAttachmentData } from './ui_message';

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

const toModel = (messages: AgentUIMessage[]) =>
  convertToModelMessages<AgentUIMessage>(messages, { convertDataPart: dataPartToModelText });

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
});
