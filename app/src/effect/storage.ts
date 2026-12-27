import { Context, Effect, Layer, Redacted } from 'effect';
import type { PutObjectCommandInput } from '@aws-sdk/client-s3';
import { isValidImageAssetS3Key, type ImageAssetS3Key } from '~/utils/s3/image_asset_key';
import { isAgentImageKey, type AgentImageMediaType } from '~/utils/s3/agent_image_key';
import { AppConfig } from './config';
import { StorageError } from './errors';

export type { ImageAssetS3Key };

/** Presigned GET URL lifetime for browser downloads. */
export const PRESIGNED_DOWNLOAD_EXPIRES_IN_SECONDS = 10 * 60;

/** S3 `DeleteObjects` takes at most this many keys per call. */
const DELETE_OBJECTS_BATCH = 1000;

/**
 * Tags on agent chat images: `state=pending` until the message is accepted by the chat route,
 * then `state=sent`. A bucket lifecycle rule expires `pending` objects after a day. `owner` is the
 * uploading admin, so a chat only ever takes (and later deletes) that admin's own uploads.
 */
export type AgentImageTags = { state?: string; owner?: string };

const agentImageTagging = (state: 'pending' | 'sent', owner: string) =>
  `state=${state}&owner=${encodeURIComponent(owner)}`;

const assertAgentImageKey = (key: string) => {
  if (!isAgentImageKey(key)) throw new Error(`Invalid agent image key: ${key}`);
};

const isMissingObject = (sdk: typeof import('@aws-sdk/client-s3'), cause: unknown) =>
  cause instanceof sdk.S3ServiceException &&
  (cause.name === 'NoSuchKey' ||
    cause.name === 'NotFound' ||
    cause.$metadata.httpStatusCode === 404);

const tryStorage = <A>(operation: string, key: string | undefined, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => StorageError.make({ operation, key, cause })
  }).pipe(Effect.annotateLogs({ category: 'storage', operation, key }));

export class ObjectStorage extends Context.Service<
  ObjectStorage,
  {
    readonly uploadAssetFile: (
      key: ImageAssetS3Key,
      fileBuffer: Buffer
    ) => Effect.Effect<unknown, StorageError>;
    readonly deleteAssetFile: (key: string) => Effect.Effect<unknown, StorageError>;
    readonly getAssetFile: (key: string) => Effect.Effect<Buffer, StorageError>;
    /** Publicly fetchable GET URLs (10 min). Keys must be valid image asset keys. */
    readonly getPresignedDownloadUrls: (
      keys: readonly string[]
    ) => Effect.Effect<Record<string, string>, StorageError>;
    /** Store an agent chat image, tagged `state=pending` (expires unless a message sends it). */
    readonly putAgentImage: (input: {
      key: string;
      bytes: Uint8Array;
      mediaType: AgentImageMediaType;
      owner: string;
    }) => Effect.Effect<void, StorageError>;
    /** The image's tags, or `null` when it no longer exists. */
    readonly getAgentImageTags: (key: string) => Effect.Effect<AgentImageTags | null, StorageError>;
    readonly getAgentImageBytes: (key: string) => Effect.Effect<Uint8Array, StorageError>;
    /** Retag `state=sent` (idempotent): the lifecycle rule no longer expires them. */
    readonly tagAgentImagesSent: (
      keys: readonly string[],
      owner: string
    ) => Effect.Effect<void, StorageError>;
    readonly deleteAgentImages: (keys: readonly string[]) => Effect.Effect<void, StorageError>;
    /** Delete an unsent upload of `owner`'s; a sent image is never deleted. Whether it was. */
    readonly deletePendingAgentImage: (
      key: string,
      owner: string
    ) => Effect.Effect<boolean, StorageError>;
    /** Short-lived (10 min) GET URL for the browser. */
    readonly signAgentImageUrl: (key: string) => Effect.Effect<string, StorageError>;
  }
>()('ObjectStorage') {
  static readonly Live = Layer.effect(ObjectStorage)(
    Effect.gen(function* () {
      const config = yield* AppConfig;
      // The AWS SDK is imported on first use, not with the runtime every page load builds.
      const connect = async () => {
        const sdk = await import('@aws-sdk/client-s3');
        const s3 = new sdk.S3Client({
          region: config.awsRegion,
          credentials: {
            accessKeyId: config.awsAccessKeyId,
            secretAccessKey: Redacted.value(config.awsSecretAccessKey)
          }
        });
        return { sdk, s3 };
      };
      let connection: ReturnType<typeof connect> | undefined;
      const loadS3 = () => (connection ??= connect());
      const signGetUrl = async (key: string) => {
        const [{ sdk, s3 }, { getSignedUrl }] = await Promise.all([
          loadS3(),
          import('@aws-sdk/s3-request-presigner')
        ]);
        return getSignedUrl(s3, new sdk.GetObjectCommand({ Bucket: bucket, Key: key }), {
          expiresIn: PRESIGNED_DOWNLOAD_EXPIRES_IN_SECONDS
        });
      };
      const bucket = config.awsS3BucketName;

      return {
        uploadAssetFile: (key, fileBuffer) =>
          tryStorage('uploadAssetFile', key, async () => {
            const { sdk, s3 } = await loadS3();
            if (!isValidImageAssetS3Key(key)) {
              throw new Error(`Invalid asset key: ${key}`);
            }
            const { default: mime } = await import('mime-types');
            const uploadParams: PutObjectCommandInput = {
              Bucket: bucket,
              Key: key,
              Body: fileBuffer,
              ContentType: mime.lookup(key) || 'application/octet-stream',
              StorageClass: sdk.StorageClass.STANDARD
            };
            return s3.send(new sdk.PutObjectCommand(uploadParams));
          }),
        deleteAssetFile: (key) =>
          tryStorage('deleteAssetFile', key, async () => {
            const { sdk, s3 } = await loadS3();
            if (!isValidImageAssetS3Key(key)) {
              throw new Error(`Invalid asset key: ${key}`);
            }
            return s3.send(
              new sdk.DeleteObjectCommand({
                Bucket: bucket,
                Key: key
              })
            );
          }),
        getAssetFile: (key) =>
          tryStorage('getAssetFile', key, async () => {
            const { sdk, s3 } = await loadS3();
            if (!isValidImageAssetS3Key(key)) {
              throw new Error(`Invalid asset key: ${key}`);
            }
            const result = await s3.send(
              new sdk.GetObjectCommand({
                Bucket: bucket,
                Key: key
              })
            );
            const bytes = await result.Body?.transformToByteArray();
            if (!bytes) {
              throw new Error(`Empty S3 object body for key: ${key}`);
            }
            return Buffer.from(bytes);
          }),
        getPresignedDownloadUrls: (keys) =>
          tryStorage('getPresignedDownloadUrls', keys[0], async () => {
            const urls: Record<string, string> = {};
            for (const key of keys) {
              if (!isValidImageAssetS3Key(key)) {
                throw new Error(`Invalid asset key: ${key}`);
              }
              urls[key] = await signGetUrl(key);
            }
            return urls;
          }),
        putAgentImage: ({ key, bytes, mediaType, owner }) =>
          tryStorage('putAgentImage', key, async () => {
            const { sdk, s3 } = await loadS3();
            assertAgentImageKey(key);
            await s3.send(
              new sdk.PutObjectCommand({
                Bucket: bucket,
                Key: key,
                Body: bytes,
                ContentType: mediaType,
                CacheControl: 'private, max-age=86400',
                Tagging: agentImageTagging('pending', owner),
                StorageClass: sdk.StorageClass.STANDARD
              })
            );
          }),
        getAgentImageTags: (key) =>
          tryStorage('getAgentImageTags', key, async () => {
            const { sdk, s3 } = await loadS3();
            assertAgentImageKey(key);
            try {
              const result = await s3.send(
                new sdk.GetObjectTaggingCommand({ Bucket: bucket, Key: key })
              );
              const tags: AgentImageTags = {};
              for (const tag of result.TagSet ?? []) {
                if (tag.Key === 'state') tags.state = tag.Value;
                else if (tag.Key === 'owner') tags.owner = tag.Value;
              }
              return tags;
            } catch (cause) {
              if (isMissingObject(sdk, cause)) return null;
              throw cause;
            }
          }),
        getAgentImageBytes: (key) =>
          tryStorage('getAgentImageBytes', key, async () => {
            const { sdk, s3 } = await loadS3();
            assertAgentImageKey(key);
            const result = await s3.send(new sdk.GetObjectCommand({ Bucket: bucket, Key: key }));
            const bytes = await result.Body?.transformToByteArray();
            if (!bytes) throw new Error(`Empty S3 object body for key: ${key}`);
            return bytes;
          }),
        tagAgentImagesSent: (keys, owner) =>
          tryStorage('tagAgentImagesSent', keys[0], async () => {
            const { sdk, s3 } = await loadS3();
            keys.forEach(assertAgentImageKey);
            await Promise.all(
              keys.map((key) =>
                s3.send(
                  new sdk.PutObjectTaggingCommand({
                    Bucket: bucket,
                    Key: key,
                    Tagging: {
                      TagSet: [
                        { Key: 'state', Value: 'sent' },
                        { Key: 'owner', Value: owner }
                      ]
                    }
                  })
                )
              )
            );
          }),
        deleteAgentImages: (keys) =>
          tryStorage('deleteAgentImages', keys[0], async () => {
            const { sdk, s3 } = await loadS3();
            keys.forEach(assertAgentImageKey);
            for (let start = 0; start < keys.length; start += DELETE_OBJECTS_BATCH) {
              const batch = keys.slice(start, start + DELETE_OBJECTS_BATCH);
              const result = await s3.send(
                new sdk.DeleteObjectsCommand({
                  Bucket: bucket,
                  Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true }
                })
              );
              const failed = result.Errors?.[0];
              if (failed) throw new Error(`Could not delete ${failed.Key}: ${failed.Message}`);
            }
          }),
        deletePendingAgentImage: (key, owner) =>
          tryStorage('deletePendingAgentImage', key, async () => {
            const { sdk, s3 } = await loadS3();
            assertAgentImageKey(key);
            let tagSet;
            try {
              tagSet = (
                await s3.send(new sdk.GetObjectTaggingCommand({ Bucket: bucket, Key: key }))
              ).TagSet;
            } catch (cause) {
              if (isMissingObject(sdk, cause)) return false;
              throw cause;
            }
            const tag = (name: string) => tagSet?.find((item) => item.Key === name)?.Value;
            if (tag('state') !== 'pending' || tag('owner') !== owner) return false;
            await s3.send(new sdk.DeleteObjectCommand({ Bucket: bucket, Key: key }));
            return true;
          }),
        signAgentImageUrl: (key) =>
          tryStorage('signAgentImageUrl', key, async () => {
            assertAgentImageKey(key);
            return signGetUrl(key);
          })
      };
    })
  );
}
