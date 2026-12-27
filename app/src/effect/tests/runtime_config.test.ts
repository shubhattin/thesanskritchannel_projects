import { describe, expect, it } from 'vitest';
import { Effect, Exit } from 'effect';
import { AiProvider, OpenAiBatchClient } from '../ai';
import {
  resolveDbUrl,
  type AppConfigInput,
  type AppPublicConfigInput,
  type SharedConfigInput
} from '../config';
import { verifyQstashSignature } from '../qstash';
import { createRunners } from '../run';
import { makeAppRuntime } from '../runtime';
import { makeSiteRuntime } from '../shared_runtime';
import { ObjectStorage } from '../storage';
import { PROJECT_S3_ALIAS } from '~/constants';

const sampleShared = (): SharedConfigInput => ({
  dbUrl: 'postgresql://local/db',
  upstashRedisUrl: 'https://example.upstash.io',
  upstashRedisToken: 'redis-token',
  betterAuthUrl: 'http://localhost:5173',
  isDev: true,
  isProd: false
});

const sampleApp = (): AppConfigInput => ({
  ...sampleShared(),
  awsRegion: 'us-west-2',
  awsAccessKeyId: 'AKIAEXAMPLE',
  awsSecretAccessKey: 'secret',
  awsS3BucketName: 'bucket',
  openaiApiKey: 'sk-test',
  qstashToken: 'qstash-token',
  qstashCurrentSigningKey: 'sig_current',
  qstashNextSigningKey: 'sig_next',
  qstashBaseUrl: 'https://qstash.example.com',
  siteUrl: 'http://localhost:5173',
  mainSiteUrl: 'https://example.com',
  cloudfrontUrl: 'https://d123.cloudfront.net',
  isQstashEnabled: false
});

const samplePublic = (): AppPublicConfigInput => ({
  betterAuthUrl: 'http://localhost:5173',
  cloudfrontUrl: 'https://d123.cloudfront.net',
  siteUrl: 'http://localhost:5173',
  mainSiteUrl: 'https://example.com'
});

describe('resolveDbUrl (runtime fixtures)', () => {
  it('selects url from DB_MODE', () => {
    expect(
      resolveDbUrl({
        DB_MODE: 'PROD',
        PG_DATABASE_URL: 'postgresql://local/db',
        PG_DATABASE_URL1: 'postgresql://prod/db'
      })
    ).toBe('postgresql://prod/db');
  });
});

describe('makeAppRuntime / makeSiteRuntime', () => {
  it('builds an app runtime and runners from fixtures', async () => {
    const runtime = makeAppRuntime(sampleApp(), samplePublic());
    const runners = createRunners(runtime);
    expect(runtime.runPromise).toBeTypeOf('function');
    expect(runners.runTrpcEffect).toBeTypeOf('function');
    expect(runners.runServerEffect).toBeTypeOf('function');
    expect(runners.runRouteEffect).toBeTypeOf('function');
    expect(runners.runQstashEffect).toBeTypeOf('function');
    await runtime.dispose();
  });

  it('builds a site runtime and runners from fixtures', async () => {
    const runtime = makeSiteRuntime(sampleShared());
    const runners = createRunners(runtime);
    expect(runtime.runPromise).toBeTypeOf('function');
    expect(runners.runServerEffect).toBeTypeOf('function');
    expect(runners.runRouteEffect).toBeTypeOf('function');
    await runtime.dispose();
  });

  it('fails at first use when app config is invalid', async () => {
    const runtime = makeAppRuntime({ ...sampleApp(), openaiApiKey: '' }, samplePublic());
    const exit = await runtime.runPromiseExit(Effect.void);
    expect(Exit.isFailure(exit)).toBe(true);
    await runtime.dispose();
  });

  it('fails at first use when site config is invalid', async () => {
    const runtime = makeSiteRuntime({ ...sampleShared(), dbUrl: '' });
    const exit = await runtime.runPromiseExit(Effect.void);
    expect(Exit.isFailure(exit)).toBe(true);
    await runtime.dispose();
  });
});

describe('SDK clients loaded on first use', () => {
  it('builds each client once and shares it', async () => {
    const runtime = makeAppRuntime(sampleApp(), samplePublic());
    const [ai, ai_again, batch, batch_again] = await runtime.runPromise(
      Effect.all([
        AiProvider.clients,
        AiProvider.clients,
        OpenAiBatchClient.client,
        OpenAiBatchClient.client
      ])
    );
    expect(ai).toBe(ai_again);
    expect(ai.gateway).toBeTypeOf('function');
    expect(ai.openaiSdk.apiKey).toBe('sk-test');
    expect(batch).toBe(batch_again);
    expect(batch.apiKey).toBe('sk-test');
    await runtime.dispose();
  });

  it('signs S3 URLs with the configured bucket, region and key', async () => {
    const runtime = makeAppRuntime(sampleApp(), samplePublic());
    const url = await runtime.runPromise(
      Effect.flatMap(ObjectStorage, (storage) =>
        storage.signAgentImageUrl(
          `${PROJECT_S3_ALIAS}/agent_chat_images/abcdefghij0123456789a.webp`
        )
      )
    );
    expect(url).toContain('bucket.s3.us-west-2.amazonaws.com');
    expect(url).toContain('AKIAEXAMPLE');
    expect(url).toContain('X-Amz-Expires=600');
    await runtime.dispose();
  });

  it('rejects a bad QStash signature as unauthorized', async () => {
    const runtime = makeAppRuntime(sampleApp(), samplePublic());
    const error = await runtime.runPromise(Effect.flip(verifyQstashSignature('bad', '{}')));
    expect(error._tag).toBe('UnauthorizedError');
    await runtime.dispose();
  });
});
