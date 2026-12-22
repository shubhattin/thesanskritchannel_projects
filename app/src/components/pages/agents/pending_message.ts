import type { ComposerMessage } from './chat/composer_message';

/**
 * The first message of a chat started from the New chat screen (text, attached files and
 * uploaded images, which are only metadata). The chat is created first, then the chat page picks
 * this up and sends it — so the reply streams on the chat's own URL. Kept in sessionStorage
 * (module state as fallback) so a reload between create and mount doesn't orphan the chat.
 */
const pending = new Map<string, ComposerMessage>();

const storageKey = (chatId: string) => `agent-pending-message:${chatId}`;

function readStored(chatId: string): ComposerMessage | undefined {
  try {
    const stored = sessionStorage.getItem(storageKey(chatId));
    if (stored === null) return undefined;
    const parsed: unknown = JSON.parse(stored);
    // SAFETY: only `setPendingMessage` writes this key, always a ComposerMessage.
    const message = parsed as Partial<ComposerMessage>;
    return {
      text: message.text ?? '',
      attachments: message.attachments ?? [],
      images: message.images ?? []
    };
  } catch {
    return undefined;
  }
}

export function setPendingMessage(chatId: string, message: ComposerMessage) {
  pending.set(chatId, message);
  try {
    sessionStorage.setItem(storageKey(chatId), JSON.stringify(message));
  } catch {
    // Private mode, or attachments past the storage quota: module state still covers the
    // same-tab flow.
  }
}

export function takePendingMessage(chatId: string): ComposerMessage | undefined {
  const message = pending.get(chatId) ?? readStored(chatId);
  pending.delete(chatId);
  try {
    sessionStorage.removeItem(storageKey(chatId));
  } catch {
    // ignore
  }
  return message;
}
