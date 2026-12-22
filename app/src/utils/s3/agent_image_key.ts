import { nanoid } from 'nanoid';
import { PROJECT_S3_ALIAS } from '~/constants';

/**
 * Images attached in the admin agent chat. Flat keys with a random unguessable id (no chat id):
 * `003_projects_portal/agent_chat_images/<id>.webp` (`.jpg` for the JPEG fallback).
 * No node-only imports: the client validates keys too.
 */
export const AGENT_IMAGE_KEY_PREFIX = `${PROJECT_S3_ALIAS}/agent_chat_images/` as const;

export type AgentImageMediaType = 'image/webp' | 'image/jpeg';

export type AgentImageS3Key = `${typeof AGENT_IMAGE_KEY_PREFIX}${string}.${'webp' | 'jpg'}`;

const AGENT_IMAGE_KEY_PATTERN = new RegExp(
  `^${PROJECT_S3_ALIAS}/agent_chat_images/[A-Za-z0-9_-]{10,64}\\.(webp|jpg)$`
);

export const isAgentImageKey = (key: string): key is AgentImageS3Key =>
  AGENT_IMAGE_KEY_PATTERN.test(key);

export const agentImageExtension = (mediaType: AgentImageMediaType) =>
  mediaType === 'image/webp' ? 'webp' : 'jpg';

/** A fresh key for an uploaded agent chat image (nanoid: `[A-Za-z0-9_-]{21}`). */
export const buildAgentImageKey = (
  mediaType: AgentImageMediaType,
  id: string = nanoid(21)
): AgentImageS3Key => `${AGENT_IMAGE_KEY_PREFIX}${id}.${agentImageExtension(mediaType)}`;
