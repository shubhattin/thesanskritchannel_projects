import { error } from '@sveltejs/kit';
import { Effect } from 'effect';
import type { RequestHandler } from './$types';
import { protected_admin_route_check } from '~/api/api_init';
import { isAgentImageKey, MAX_STORED_IMAGE_BYTES } from '~/agents/image_attachments';
import { storeAgentImage } from '~/agents/server/chat_images';
import { runRouteEffect, runServerEffect } from '~/effect/app_runtime.server';
import { NotFoundError } from '~/effect/errors';
import { ObjectStorage } from '~/effect/storage';

/** Multipart overhead allowed on top of the image itself. */
const FORM_OVERHEAD_BYTES = 64 * 1024;

/** The signed URL lives 10 minutes; let the browser reuse the redirect for half of that. */
const REDIRECT_CACHE_SECONDS = 5 * 60;

const requireAdmin = async (request: Request) => {
  const user = await runServerEffect(protected_admin_route_check(request.headers));
  if (!user) throw error(401, 'UNAUTHORIZED');
  return user;
};

/** Cookie auth: reject cross-site writes outright. */
const requireSameOrigin = (request: Request, url: URL) => {
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) throw error(403, 'Cross-site request rejected');
};

const keyParam = (url: URL) => {
  const key = url.searchParams.get('key') ?? '';
  if (!isAgentImageKey(key)) throw error(400, 'Invalid image key');
  return key;
};

/**
 * Agent chat image upload: multipart `image` (already resized to WebP / JPEG in the browser) →
 * `{ key, mediaType, size }`. Stored `state=pending` until a message sends it.
 */
export const POST: RequestHandler = async ({ request, url }) => {
  requireSameOrigin(request, url);
  const user = await requireAdmin(request);

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_STORED_IMAGE_BYTES + FORM_OVERHEAD_BYTES) {
    return Response.json({ error: 'The image is too large' }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const image = form?.get('image');
  if (!(image instanceof Blob) || image.size === 0) {
    return Response.json({ error: 'No image' }, { status: 400 });
  }
  if (image.size > MAX_STORED_IMAGE_BYTES) {
    return Response.json({ error: 'The image is too large' }, { status: 413 });
  }
  const bytes = new Uint8Array(await image.arrayBuffer());

  return runRouteEffect(storeAgentImage({ bytes, declaredType: image.type, owner: user.id }));
};

/**
 * Discard an upload whose chip was removed before sending. Only deletes while it is still
 * `state=pending` and the requester uploaded it, so a sent image is never deleted this way.
 */
export const DELETE: RequestHandler = async ({ request, url }) => {
  requireSameOrigin(request, url);
  const user = await requireAdmin(request);
  const key = keyParam(url);

  return runRouteEffect(
    Effect.gen(function* () {
      const storage = yield* ObjectStorage;
      const deleted = yield* storage.deletePendingAgentImage(key, user.id);
      return { deleted };
    })
  );
};

/** Display an image (thumbnails, previews): 302 to a short-lived signed URL. */
export const GET: RequestHandler = async ({ request, url }) => {
  const user = await requireAdmin(request);
  const key = keyParam(url);

  return runRouteEffect(
    Effect.gen(function* () {
      const storage = yield* ObjectStorage;
      // Chats belong to one admin each: only the admin who uploaded an image may view it.
      const tags = yield* storage.getAgentImageTags(key);
      if (tags?.owner !== user.id)
        return yield* Effect.fail(
          NotFoundError.make({ resource: 'agent_image', message: 'Image not found' })
        );
      return yield* storage.signAgentImageUrl(key);
    }),
    {
      onSuccess: (signed) =>
        new Response(null, {
          status: 302,
          headers: {
            Location: signed,
            'Cache-Control': `private, max-age=${REDIRECT_CACHE_SECONDS}`
          }
        })
    }
  );
};
