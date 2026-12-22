import type { AgentUIMessage, ImageAttachmentData, TextAttachmentData } from '~/agents/ui_message';

/** What the composer sends: the typed text plus any attached text files and uploaded images. */
export type ComposerMessage = {
  text: string;
  attachments: TextAttachmentData[];
  images: ImageAttachmentData[];
};

/** A text-only message (suggestions, voice). */
export const textMessage = (text: string): ComposerMessage => ({
  text,
  attachments: [],
  images: []
});

/** Whether a message has anything to send. */
export const hasComposerContent = ({ text, attachments, images }: ComposerMessage) =>
  text.trim().length > 0 || attachments.length > 0 || images.length > 0;

/** A composed message as UI parts: text attachments, then images, then the text (if non-empty). */
export const toUserParts = ({
  text,
  attachments,
  images
}: ComposerMessage): AgentUIMessage['parts'] => [
  ...attachments.map((data) => ({ type: 'data-text_attachment' as const, data })),
  ...images.map((data) => ({ type: 'data-image_attachment' as const, data })),
  ...(text.trim().length > 0 ? [{ type: 'text' as const, text }] : [])
];

/** One-line summary of a message, e.g. for the queue: its text plus the attached file names. */
export function composerMessageLabel({ text, attachments, images }: ComposerMessage): string {
  const files = [...attachments, ...images].map((file) => file.name);
  if (files.length === 0) return text;
  return text ? `${text} (${files.join(', ')})` : files.join(', ');
}
