/**
 * Adds (or replaces) the bucket lifecycle rule that expires agent chat image uploads which were
 * never sent: objects under `<alias>/agent_chat_images/` still tagged `state=pending` after a day.
 * Every other lifecycle rule on the bucket is left untouched.
 *
 * Dry run by default (prints the current and the resulting configuration):
 *   cd app/src/db/scripts && bun agent_images_lifecycle.ts
 * Write it:
 *   cd app/src/db/scripts && bun agent_images_lifecycle.ts --apply
 *
 * Needs s3:GetLifecycleConfiguration and s3:PutLifecycleConfiguration on the bucket.
 */
import {
  GetBucketLifecycleConfigurationCommand,
  PutBucketLifecycleConfigurationCommand,
  type PutBucketLifecycleConfigurationCommandInput,
  S3Client,
  S3ServiceException,
  type LifecycleRule
} from '@aws-sdk/client-s3';
import * as dotenv from 'dotenv';
import { z } from 'zod';
import { PROJECT_S3_ALIAS } from '../../constants';

dotenv.config({ path: '../../../.env' });

const APPLY = process.argv.slice(2).includes('--apply');
const RULE_ID = `${PROJECT_S3_ALIAS}-agent-chat-images-pending`;
const PREFIX = `${PROJECT_S3_ALIAS}/agent_chat_images/`;

const env = z
  .object({
    AWS_REGION: z.string().min(1),
    AWS_ACCESS_KEY_ID: z.string().min(1),
    AWS_SECRET_ACCESS_KEY: z.string().min(1),
    AWS_S3_FILES_BUCKET_NAME: z.string().min(1)
  })
  .parse(process.env);

const s3 = new S3Client({
  region: env.AWS_REGION,
  credentials: {
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY
  }
});
const Bucket = env.AWS_S3_FILES_BUCKET_NAME;

const pendingRule: LifecycleRule = {
  ID: RULE_ID,
  Status: 'Enabled',
  Filter: {
    And: {
      Prefix: PREFIX,
      Tags: [{ Key: 'state', Value: 'pending' }]
    }
  },
  Expiration: { Days: 1 }
};

/** The bucket's lifecycle config as it is now (the rules and the bucket-wide transition size). */
async function currentConfig() {
  try {
    const result = await s3.send(new GetBucketLifecycleConfigurationCommand({ Bucket }));
    return {
      rules: result.Rules ?? [],
      transitionMinSize: result.TransitionDefaultMinimumObjectSize
    };
  } catch (cause) {
    if (cause instanceof S3ServiceException && cause.name === 'NoSuchLifecycleConfiguration') {
      const rules: LifecycleRule[] = [];
      return { rules, transitionMinSize: undefined };
    }
    throw cause;
  }
}

async function main() {
  const { rules: before, transitionMinSize } = await currentConfig();
  const after = [...before.filter((rule) => rule.ID !== RULE_ID), pendingRule];

  console.log(`Bucket: ${Bucket}`);
  // Written back unchanged: leaving it out would reset the bucket's setting to the default.
  console.log(`Transition default minimum object size: ${transitionMinSize ?? '(not set)'}`);
  console.log('Current lifecycle rules:');
  console.log(JSON.stringify(before, null, 2));
  console.log('Resulting lifecycle rules:');
  console.log(JSON.stringify(after, null, 2));

  if (!APPLY) {
    console.log('Dry run: nothing written. Re-run with --apply to write this configuration.');
    return;
  }
  const input: PutBucketLifecycleConfigurationCommandInput = {
    Bucket,
    LifecycleConfiguration: { Rules: after }
  };
  if (transitionMinSize) input.TransitionDefaultMinimumObjectSize = transitionMinSize;
  await s3.send(new PutBucketLifecycleConfigurationCommand(input));
  console.log(`Applied: rule ${RULE_ID} is in place.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
