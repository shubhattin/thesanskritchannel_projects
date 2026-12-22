import { z } from 'zod';
import {
  AGENT_IMAGE_KEY_PREFIX,
  isAgentImageKey,
  type AgentImageMediaType
} from '~/utils/s3/agent_image_key';
import type { AgentUIMessage, ImageAttachmentData } from '~/agents/ui_message';

export { AGENT_IMAGE_KEY_PREFIX, isAgentImageKey, type AgentImageMediaType };

/** Maximum images attached to a single message. */
export const MAX_IMAGE_ATTACHMENTS = 4;

/** Maximum images in an entire chat (sent, queued and in the composer). */
export const MAX_CHAT_IMAGE_ATTACHMENTS = 20;

/** Largest file the picker / paste / drop accepts, before resizing in the browser. */
export const MAX_IMAGE_INPUT_BYTES = 10 * 1024 * 1024;

/** Largest resized image the upload route stores. */
export const MAX_STORED_IMAGE_BYTES = 1.5 * 1024 * 1024;

/** Resize to fit this long edge… */
export const IMAGE_MAX_EDGE = 1568;

/** …and this many pixels (keeps the aspect ratio, never upscales). */
export const IMAGE_MAX_PIXELS = 1_150_000;

const ACCEPTED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/avif'
]);

const ACCEPTED_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.heic',
  '.heif',
  '.avif'
]);

/** `accept` attribute for the file picker (HEIC/AVIF only work where the browser decodes them). */
export const IMAGE_FILE_ACCEPT = [...ACCEPTED_IMAGE_TYPES, ...ACCEPTED_IMAGE_EXTENSIONS].join(',');

export const image_attachment_schema = z.object({
  id: z.string().min(1).max(64),
  key: z.string().refine(isAgentImageKey, 'Invalid image key'),
  name: z.string().min(1).max(200),
  mediaType: z.enum(['image/webp', 'image/jpeg']),
  size: z.number().int().min(1).max(MAX_STORED_IMAGE_BYTES),
  width: z.number().int().min(1).max(IMAGE_MAX_EDGE),
  height: z.number().int().min(1).max(IMAGE_MAX_EDGE)
});

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot).toLowerCase();
};

const mimeOf = (type: string) => type.split(';')[0]?.trim().toLowerCase() ?? '';

/** An image type the composer takes (PNG, JPEG, WebP, GIF; HEIC/AVIF if the browser decodes them). */
export function isAcceptedImageFile(file: { name: string; type: string }): boolean {
  const mime = mimeOf(file.type);
  if (mime) return ACCEPTED_IMAGE_TYPES.has(mime);
  return ACCEPTED_IMAGE_EXTENSIONS.has(extensionOf(file.name));
}

/** Any image (supported or not): routed to the image path, which explains what it can't take. */
export function isImageFile(file: { name: string; type: string }): boolean {
  return mimeOf(file.type).startsWith('image/') || isAcceptedImageFile(file);
}

export type ImageSize = { width: number; height: number };

/** Size that fits within `IMAGE_MAX_EDGE` and `IMAGE_MAX_PIXELS`, keeping the aspect ratio. */
export function fitImageSize(width: number, height: number): ImageSize {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 };
  const scale = Math.min(
    1,
    IMAGE_MAX_EDGE / Math.max(width, height),
    Math.sqrt(IMAGE_MAX_PIXELS / (width * height))
  );
  if (scale >= 1) return { width: Math.round(width), height: Math.round(height) };
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale))
  };
}

/** The stored type from the file's magic bytes: WebP (`RIFF....WEBP`) or JPEG (`FF D8 FF`). */
export function sniffImageType(bytes: Uint8Array): AgentImageMediaType | null {
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

/** Anything with message parts (a UI message, or a stored row). */
type WithParts = Pick<AgentUIMessage, 'parts'>;

export function messageImageAttachments(message: WithParts): ImageAttachmentData[] {
  return message.parts.flatMap((part) =>
    part.type === 'data-image_attachment' ? [part.data] : []
  );
}

/** Every image key used in the messages, each once, in order. */
export function collectImageKeys(messages: readonly WithParts[]): string[] {
  const keys = new Set<string>();
  for (const message of messages) {
    for (const image of messageImageAttachments(message)) keys.add(image.key);
  }
  return [...keys];
}

/** Images attached across a list of messages (the chat-wide cap). */
export function countChatImages(messages: readonly WithParts[]): number {
  return messages.reduce((sum, message) => sum + messageImageAttachments(message).length, 0);
}

/** Keys in `before` that no message in `after` still uses (an edited message may keep its image). */
export function removedImageKeys(
  before: readonly WithParts[],
  after: readonly WithParts[]
): string[] {
  const kept = new Set(collectImageKeys(after));
  return collectImageKeys(before).filter((key) => !kept.has(key));
}

/** Validate a message's images: per-message and chat-wide counts and the keys (client & server). */
export function validateMessageImages(
  incoming: readonly ImageAttachmentData[],
  historyCount = 0
): string | null {
  if (incoming.length > MAX_IMAGE_ATTACHMENTS) {
    return `Attach at most ${MAX_IMAGE_ATTACHMENTS} images per message.`;
  }
  if (historyCount + incoming.length > MAX_CHAT_IMAGE_ATTACHMENTS) {
    return `A chat holds at most ${MAX_CHAT_IMAGE_ATTACHMENTS} images; start a new chat to attach more.`;
  }
  const seen = new Set<string>();
  for (const image of incoming) {
    const extension = image.mediaType === 'image/webp' ? '.webp' : '.jpg';
    if (!isAgentImageKey(image.key) || !image.key.endsWith(extension)) {
      return `“${image.name}” is not a valid uploaded image.`;
    }
    if (seen.has(image.key)) return `“${image.name}” is attached twice.`;
    seen.add(image.key);
  }
  return null;
}

/** Pick a non-colliding name for a pasted image (`pasted-image-1.webp`, `pasted-image-2.webp`, …). */
export function nextPastedImageName(existing: readonly string[]): string {
  const taken = new Set(existing.map((name) => name.toLowerCase().replace(/\.jpg$/, '.webp')));
  for (let index = 1; index < 100; index += 1) {
    const candidate = `pasted-image-${index}.webp`;
    if (!taken.has(candidate)) return candidate;
  }
  return `pasted-image-${Date.now().toString(36)}.webp`;
}

/** Same-origin URL that redirects to a short-lived signed URL (thumbnails, previews). */
export const agentImageUrl = (key: string) => `/api/agents/images?key=${encodeURIComponent(key)}`;

export function formatImageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Text the model gets in place of an image whose bytes are gone (deleted, or the fetch failed). */
export const missingImageText = (name: string) => `(Image "${name}" is no longer available.)`;
