import type { DataUIPart, FilePart, TextPart } from 'ai';
import { image_attachment_schema, missingImageText } from '~/agents/image_attachments';
import { text_attachment_schema, textAttachmentToModelText } from '~/agents/text_attachments';
import type { AgentDataTypes, AgentUIMessage } from '~/agents/ui_message';

/** `dataSchemas` for `validateUIMessages`: every custom `data-*` part a message may carry. */
export const AGENT_DATA_SCHEMAS = {
  text_attachment: text_attachment_schema,
  image_attachment: image_attachment_schema
};

/** Image bytes by S3 key, fetched before the (sync) conversion. */
export type ImageBytes = ReadonlyMap<string, Uint8Array>;

const NO_IMAGES: ImageBytes = new Map();

/**
 * `convertDataPart` for `convertToModelMessages`: attached text files become prompt text, and
 * attached images become file parts with their bytes (or a note when the bytes are gone).
 * Pure over the stored part and the bytes, so a message renders the same every turn (caching).
 */
export function dataPartConverter(imageBytes: ImageBytes = NO_IMAGES) {
  return (part: DataUIPart<AgentDataTypes>): TextPart | FilePart | undefined => {
    if (part.type === 'data-text_attachment') {
      return { type: 'text', text: textAttachmentToModelText(part.data) };
    }
    if (part.type === 'data-image_attachment') {
      const data = imageBytes.get(part.data.key);
      if (!data) return { type: 'text', text: missingImageText(part.data.name) };
      return { type: 'file', mediaType: part.data.mediaType, data };
    }
    return undefined;
  };
}

/**
 * Re-parse the incoming message's attachment parts so only the schema's fields are stored
 * (client-sent extras are dropped before the message is saved and replayed every turn).
 */
export function normalizeAttachmentParts(message: AgentUIMessage): AgentUIMessage {
  if (
    !message.parts.some(
      (part) => part.type === 'data-text_attachment' || part.type === 'data-image_attachment'
    )
  ) {
    return message;
  }
  return {
    ...message,
    parts: message.parts.map((part) => {
      if (part.type === 'data-text_attachment') {
        return { ...part, data: text_attachment_schema.parse(part.data) };
      }
      if (part.type === 'data-image_attachment') {
        return { ...part, data: image_attachment_schema.parse(part.data) };
      }
      return part;
    })
  };
}
