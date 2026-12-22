import { z } from 'zod';
import {
  MAX_STORED_IMAGE_BYTES,
  agentImageUrl,
  fitImageSize,
  type AgentImageMediaType
} from '~/agents/image_attachments';
import type { ImageAttachmentData } from '~/agents/ui_message';

/**
 * Browser-only image handling for the agent composer (canvas, fetch): resize and re-encode an
 * image, upload it, discard an unsent upload. The pure rules live in `~/agents/image_attachments`.
 */

/** An image chip in the composer: uploading (local preview), ready (uploaded) or failed. */
export type ComposerImage = {
  id: string;
  name: string;
  status: 'uploading' | 'ready' | 'error';
  /** Object URL of the picked file while it uploads; revoked once it is done or removed. */
  preview_url?: string;
  /** The picked file, kept for Retry. */
  file?: File;
  data?: ImageAttachmentData;
  error?: string;
};

/** What a chip shows: the local preview while uploading, then the display route. */
export const composerImageSrc = (image: ComposerImage) =>
  image.preview_url ?? (image.data ? agentImageUrl(image.data.key) : undefined);

export type PreparedImage = {
  blob: Blob;
  mediaType: AgentImageMediaType;
  width: number;
  height: number;
};

const QUALITY = 0.85;
/** Lower qualities, only tried when an encode is still over `MAX_STORED_IMAGE_BYTES`. */
const FALLBACK_QUALITIES = [0.7, 0.55];

const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * Resize to fit `IMAGE_MAX_EDGE` and `IMAGE_MAX_PIXELS` (never upscaling) and re-encode as WebP,
 * or JPEG where the browser can't encode WebP (older Safari). Re-encoding drops EXIF / GPS;
 * phone photos stay upright (`imageOrientation: 'from-image'`); GIFs keep their first frame.
 */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This browser cannot read that image (try PNG, JPEG or WebP).');
  }
  try {
    const { width, height } = fitImageSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not process the image.');
    context.imageSmoothingQuality = 'high';

    const draw = (background?: string) => {
      context.clearRect(0, 0, width, height);
      if (background) {
        context.fillStyle = background;
        context.fillRect(0, 0, width, height);
      }
      context.drawImage(bitmap, 0, 0, width, height);
    };

    draw();
    let mediaType: AgentImageMediaType = 'image/webp';
    let blob = await toBlob(canvas, 'image/webp', QUALITY);
    if (!blob || blob.type !== 'image/webp') {
      // No WebP encoder: JPEG has no alpha, so flatten transparency onto white.
      mediaType = 'image/jpeg';
      draw('#ffffff');
      blob = await toBlob(canvas, 'image/jpeg', QUALITY);
    }
    for (const quality of FALLBACK_QUALITIES) {
      if (!blob || blob.size <= MAX_STORED_IMAGE_BYTES) break;
      blob = await toBlob(canvas, mediaType, quality);
    }
    if (!blob || blob.type !== mediaType) throw new Error('Could not process the image.');
    if (blob.size > MAX_STORED_IMAGE_BYTES) throw new Error('The image is too detailed to attach.');
    return { blob, mediaType, width, height };
  } finally {
    bitmap.close();
  }
}

const uploaded_schema = z.object({
  key: z.string(),
  mediaType: z.enum(['image/webp', 'image/jpeg']),
  size: z.number()
});

const error_schema = z.object({ error: z.string() });

/** Upload a prepared image; the server answers with where it stored it. */
export async function uploadAgentImage(prepared: PreparedImage) {
  const form = new FormData();
  const extension = prepared.mediaType === 'image/webp' ? 'webp' : 'jpg';
  form.append('image', prepared.blob, `image.${extension}`);
  const response = await fetch('/api/agents/images', { method: 'POST', body: form });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(error_schema.safeParse(body).data?.error ?? 'Upload failed');
  }
  const uploaded = uploaded_schema.safeParse(body);
  if (!uploaded.success) throw new Error('Upload failed');
  return uploaded.data;
}

/** Delete an upload that was never sent. Best-effort: the lifecycle rule expires it anyway. */
export function discardAgentImage(key: string) {
  void fetch(`/api/agents/images?key=${encodeURIComponent(key)}`, {
    method: 'DELETE',
    keepalive: true
  }).catch(() => undefined);
}
