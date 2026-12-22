import type { AgentUIMessage, TextAttachmentData } from '~/agents/ui_message';

/** What the composer sends: the typed text plus any attached text files. */
export type ComposerMessage = {
  text: string;
  attachments: TextAttachmentData[];
};

/** A text-only message (suggestions, voice). */
export const textMessage = (text: string): ComposerMessage => ({ text, attachments: [] });

/** A composed message as UI parts: text attachments first, then the text (if non-empty). */
export const toUserParts = ({ text, attachments }: ComposerMessage): AgentUIMessage['parts'] => [
  ...attachments.map((data) => ({ type: 'data-text_attachment' as const, data })),
  ...(text.trim().length > 0 ? [{ type: 'text' as const, text }] : [])
];

/** One-line summary of a message, e.g. for the queue: its text plus the attached file names. */
export function composerMessageLabel({ text, attachments }: ComposerMessage): string {
  const files = attachments.map((file) => file.name);
  if (files.length === 0) return text;
  return text ? `${text} (${files.join(', ')})` : files.join(', ');
}
