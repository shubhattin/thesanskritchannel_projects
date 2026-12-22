import type { DataUIPart, TextPart } from 'ai';
import { text_attachment_schema, textAttachmentToModelText } from '~/agents/text_attachments';
import type { AgentDataTypes, AgentUIMessage } from '~/agents/ui_message';

/** `dataSchemas` for `validateUIMessages`: every custom `data-*` part a message may carry. */
export const AGENT_DATA_SCHEMAS = {
  text_attachment: text_attachment_schema
};

/**
 * `convertDataPart` for `convertToModelMessages`: attached text files become prompt text.
 * Pure over the stored part, so a message renders to the same bytes every turn (prompt caching).
 */
export function dataPartToModelText(part: DataUIPart<AgentDataTypes>): TextPart | undefined {
  if (part.type === 'data-text_attachment') {
    return { type: 'text', text: textAttachmentToModelText(part.data) };
  }
  return undefined;
}

/**
 * Re-parse the incoming message's attachment parts so only the schema's fields are stored
 * (client-sent extras are dropped before the message is saved and replayed every turn).
 */
export function normalizeAttachmentParts(message: AgentUIMessage): AgentUIMessage {
  if (!message.parts.some((part) => part.type === 'data-text_attachment')) return message;
  return {
    ...message,
    parts: message.parts.map((part) =>
      part.type === 'data-text_attachment'
        ? { ...part, data: text_attachment_schema.parse(part.data) }
        : part
    )
  };
}
