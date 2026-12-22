import { Effect } from 'effect';
import { MAX_STORED_IMAGE_BYTES, sniffImageType } from '~/agents/image_attachments';
import type { ImageAttachmentData } from '~/agents/ui_message';
import { BadRequestError } from '~/effect/errors';
import { ObjectStorage } from '~/effect/storage';
import { buildAgentImageKey } from '~/utils/s3/agent_image_key';
import { ImageBytesCache } from './image_bytes_cache';

/** Bytes of recently used chat images, so a turn rarely re-downloads the whole chat's images. */
const imageBytesCache = new ImageBytesCache(50 * 1024 * 1024);

/**
 * Store an image resized in the browser. Only WebP / JPEG by magic bytes, matching the declared
 * type, within `MAX_STORED_IMAGE_BYTES`. Tagged `state=pending` until a message sends it.
 */
export const storeAgentImage = Effect.fn('agents.store_image')(function* (input: {
  bytes: Uint8Array;
  declaredType: string;
  owner: string;
}) {
  const { bytes, declaredType, owner } = input;
  if (bytes.byteLength === 0) {
    return yield* Effect.fail(BadRequestError.make({ message: 'The image is empty' }));
  }
  if (bytes.byteLength > MAX_STORED_IMAGE_BYTES) {
    return yield* Effect.fail(BadRequestError.make({ message: 'The image is too large' }));
  }
  const mediaType = sniffImageType(bytes);
  if (!mediaType) {
    return yield* Effect.fail(BadRequestError.make({ message: 'Only WebP or JPEG uploads' }));
  }
  const declared = declaredType.split(';')[0]?.trim().toLowerCase();
  if (declared && declared !== mediaType) {
    return yield* Effect.fail(
      BadRequestError.make({ message: 'The image type does not match its content' })
    );
  }
  const key = buildAgentImageKey(mediaType);
  const storage = yield* ObjectStorage;
  yield* storage.putAgentImage({ key, bytes, mediaType, owner });
  return { key, mediaType, size: bytes.byteLength };
});

/**
 * The new message's images: each must still exist and be one this admin uploaded (keys from
 * another admin's chat are refused). Then retag them `state=sent`, so they no longer expire.
 * Idempotent: a retry of the same message passes again.
 */
export const acceptMessageImages = Effect.fn('agents.accept_images')(function* (
  images: readonly ImageAttachmentData[],
  owner: string
) {
  if (images.length === 0) return;
  const storage = yield* ObjectStorage;
  const tags = yield* Effect.forEach(images, (image) => storage.getAgentImageTags(image.key), {
    concurrency: 'unbounded'
  });
  for (const [index, image] of images.entries()) {
    const tag = tags[index];
    if (!tag) {
      return yield* Effect.fail(
        BadRequestError.make({
          message: `Image “${image.name}” is no longer available; remove it and attach it again.`
        })
      );
    }
    if (tag.owner !== owner) {
      return yield* Effect.fail(
        BadRequestError.make({ message: `Image “${image.name}” was not uploaded by you.` })
      );
    }
  }
  yield* storage.tagAgentImagesSent(
    images.map((image) => image.key),
    owner
  );
});

/**
 * Bytes for every image key in the conversation, fetched in parallel. A key that can't be read
 * is left out (the model then gets a "no longer available" note instead).
 */
export const loadImageBytes = Effect.fn('agents.load_image_bytes')(function* (
  keys: readonly string[]
) {
  if (keys.length === 0) return new Map<string, Uint8Array>();
  const storage = yield* ObjectStorage;
  const entries = yield* Effect.forEach(
    keys,
    (key) => {
      const cached = imageBytesCache.get(key);
      if (cached) return Effect.succeed([key, cached] as const);
      return storage.getAgentImageBytes(key).pipe(
        // One retry for a passing S3 hiccup before the model is told the image is gone.
        Effect.retry({ times: 1 }),
        Effect.map((bytes) => {
          imageBytesCache.set(key, bytes);
          return [key, bytes] as const;
        }),
        Effect.catch((error) =>
          Effect.logWarning('agent chat image unavailable', key, error).pipe(Effect.map(() => null))
        )
      );
    },
    { concurrency: 8 }
  );
  return new Map(entries.filter((entry) => entry !== null));
});

/** Delete images of deleted messages. Best-effort: a failure is logged, never fails the caller. */
export const deleteAgentImagesQuietly = Effect.fn('agents.delete_images')(function* (
  keys: readonly string[]
) {
  if (keys.length === 0) return;
  for (const key of keys) imageBytesCache.delete(key);
  const storage = yield* ObjectStorage;
  yield* storage
    .deleteAgentImages(keys)
    .pipe(
      Effect.catch((error) =>
        Effect.logWarning('could not delete agent chat images', keys.length, error)
      )
    );
});
