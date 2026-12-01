import { OpenAiBatchClient } from '~/effect/ai';
import { dbRun, dbTransaction } from '~/effect/database';
import { Effect } from 'effect';
import { z } from 'zod';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { protectedAdminProcedure, t } from '~/api/trpc_init';
import {
  ai_batches,
  ai_batch_responses,
  image_assets,
  project_paths,
  projects,
  texts
} from '~/db/schema';
import { getAiBatchResult, type AiBatchInput } from '~/utils/ai_batch';
import type { AiBatchPollingStatus } from '~/utils/ai_batch/types';
import { getShlokaImageBatchCustomId } from '~/utils/ai_batch/batch_custom_id';
import { deriveImageBatchUiStatus } from '~/utils/ai_batch/batch_image_status';
import {
  isResponseItemProcessed,
  bulkFailUnprocessedBatchResponses,
  batchFailureError,
  claimBatchForRetry,
  discardAiBatchEntirely,
  enqueueAiBatch,
  errMessage,
  markBatchOutputResolvedIfComplete,
  releaseBatchRetryClaim,
  scheduleOpenAiBatchCleanup,
  tryClaimBatchRow,
  updateBatchResponse
} from '~/utils/ai_batch/batch_lifecycle.server';
import {
  image_batch_metadata_schema,
  type ImageBatchMetadata
} from '~/utils/types/ai_batch_metadata';
import {
  deleteImageAssetById,
  linkImageAssetToText,
  persistImageAsset
} from '~/utils/image_assets/persist.server';
import { get_project_info_by_id } from '~/utils/project/list.server';
import { get_path_params } from '~/state/project_list';
import {
  available_image_models_schema,
  DEFAULT_IMAGE_PROMPT_TEXT_AI_MODEL,
  text_models_enum
} from '~/api/routes/ai/ai_types';
import { get_image_prompt_func, type GetImagePromptInput } from '~/api/routes/ai/get_image_prompt';
import { getCDNUrlSync } from '~/utils/cdn';
import {
  freshImageRetryMetadata,
  validateFullyFailedBatchForRetry
} from '~/utils/ai_batch/batch_retry';
import {
  trigger_batch_text_translation,
  poll_batch_text_translation,
  approve_text_translation,
  discard_text_translation_batch_response,
  discard_text_translation_batch,
  retry_failed_text_translation_batch,
  get_text_translation_batch_status,
  list_batch_translation_targets
} from './batch_ai_text';
import { runServerEffect, runTrpcEffect } from '~/effect/app_runtime.server';
import { enqueueBackground } from '~/effect/background';
import {
  BadRequestError,
  BatchError,
  ConflictError,
  DatabaseError,
  isKnownError,
  NotFoundError
} from '~/effect/errors';

/** Remap KnownError / BATCH_NOT_FOUND thrown inside dbTransaction callbacks. */
const catchDatabaseKnownCause = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catchIf(
      (err): err is E & DatabaseError => err instanceof DatabaseError,
      (err) => {
        if (isKnownError(err.cause)) return Effect.fail(err.cause);
        if (err.cause instanceof Error && err.cause.message === 'BATCH_NOT_FOUND') {
          return Effect.fail(
            ConflictError.make({ message: 'Batch was already retried or discarded' })
          );
        }
        return Effect.fail(err);
      }
    )
  );

const knownErrorMessage = (cause: unknown, fallback: string) => {
  if (isKnownError(cause) && 'message' in cause && cause.message !== undefined)
    return cause.message;
  return fallback;
};

const throwGateError = (gate: {
  code: 'NOT_FOUND' | 'BAD_REQUEST' | 'CONFLICT';
  message: string;
}) => {
  if (gate.code === 'NOT_FOUND') {
    throw NotFoundError.make({ resource: 'batch', message: gate.message });
  }
  if (gate.code === 'CONFLICT') {
    throw ConflictError.make({ message: gate.message });
  }
  throw BadRequestError.make({ message: gate.message });
};

const getOpenAiClient = Effect.fn('batch_ai_image.getOpenAiClient')(function* () {
  const { client } = yield* OpenAiBatchClient;
  return client;
});

const require_project_path_row = Effect.fn('batch_ai_image.require_project_path')(function* (
  project_id: number,
  path: string,
  operation: string
) {
  const row = yield* dbRun(operation, (db) =>
    db.query.project_paths.findFirst({
      where: (tbl, { and: andOp, eq: eqOp }) =>
        andOp(eqOp(tbl.project_id, project_id), eqOp(tbl.path, path)),
      columns: { id: true, project_id: true, path: true }
    })
  );
  if (!row) {
    return yield* Effect.fail(
      NotFoundError.make({
        resource: 'project_path',
        message: `Project path not found: ${path}`
      })
    );
  }
  return row;
});

const trigger_item_schema = z.object({
  index: z.int().min(0),
  /** Pre-generated / edited prompt; when omitted the server generates one */
  image_prompt: z.string().min(1).optional(),
  custom_instruction: z.string().optional()
});

const trigger_batch_input_schema = z.object({
  auto_approved: z.boolean().default(true),
  project_id: z.int(),
  selected_text_levels: z.array(z.int().nullable()),
  image_model: available_image_models_schema.default('gpt-image-2'),
  text_model: text_models_enum.default(DEFAULT_IMAGE_PROMPT_TEXT_AI_MODEL),
  project_key: z.string(),
  /** DB template id; null/omitted = built-in default. */
  system_prompt_template_id: z.int().nullable().optional(),
  items: z.array(trigger_item_schema).min(1)
});

type PollItem = {
  custom_id: string;
  success: boolean;
  uploaded_image_id?: number;
  message?: string;
};

type PollCoreResult =
  | { status: 'pending'; batch_id: string; openai_status: AiBatchPollingStatus }
  | { status: 'terminal_failure'; batch_id: string; openai_status: AiBatchPollingStatus }
  | { status: 'already_resolved'; batch_id: string; items: PollItem[] }
  | { status: 'processed'; batch_id: string; items: PollItem[] };

export type PollBatchShlokaImageGenResult = PollCoreResult & { message: string };

function toPollItem(custom_id: string, metadata: ImageBatchMetadata): PollItem {
  return {
    custom_id,
    success: metadata.success === true,
    uploaded_image_id: metadata.uploaded_image_id
  };
}

function buildProcessedMessage(items: PollItem[]) {
  const succeeded = items.filter((item) => item.success).length;
  const auto_connected = items.filter((item) => item.message?.startsWith('Auto-linked')).length;
  const failed = items.length - succeeded;
  const parts = [`${succeeded}/${items.length} batch item(s) succeeded`];
  if (failed > 0) parts.push(`${failed} failed`);
  if (auto_connected > 0) parts.push(`${auto_connected} auto-linked`);
  return parts.join('; ') + '.';
}

const TERMINAL_FAILURE_STATUSES: ReadonlySet<AiBatchPollingStatus> = new Set([
  'failed',
  'expired',
  'cancelled'
]);

/** Connect staged image into text_image_assets_join and remove the batch response row. */
export const approve_connect_shloka_image_func = Effect.fn('approve_connect_shloka_image_func')(
  function* (batch_id: string, custom_id: string) {
    const result = yield* catchDatabaseKnownCause(
      dbTransaction('batch_ai_image.tx.1', async (tx) => {
        const ai_batch_data = await tx.query.ai_batch_responses.findFirst({
          where: and(
            eq(ai_batch_responses.batch_id, batch_id),
            eq(ai_batch_responses.custom_id, custom_id)
          )
        });
        if (!ai_batch_data) {
          throw NotFoundError.make({
            resource: 'ai_batch_response',
            message: `No metadata found for batch_id ${batch_id} and custom_id ${custom_id}`
          });
        }
        const metadata = image_batch_metadata_schema.parse(ai_batch_data.metadata);
        if (metadata.success !== true || metadata.uploaded_image_id === undefined) {
          throw BadRequestError.make({
            message: `Image not ready for batch_id ${batch_id} and custom_id ${custom_id}`
          });
        }

        await linkImageAssetToText(tx, {
          project_path_id: metadata.project_path_id,
          index: metadata.index,
          image_asset_id: metadata.uploaded_image_id
        });

        await tx
          .delete(ai_batch_responses)
          .where(
            and(
              eq(ai_batch_responses.batch_id, batch_id),
              eq(ai_batch_responses.custom_id, custom_id)
            )
          );

        return {
          success: true as const,
          project_path_id: metadata.project_path_id,
          index: metadata.index,
          uploaded_image_id: metadata.uploaded_image_id
        };
      })
    );

    yield* enqueueBackground(() =>
      runServerEffect(scheduleOpenAiBatchCleanup(batch_id)).catch((err) => {
        console.error('[batch_ai_image] cleanup schedule failed', batch_id, err);
      })
    );
    return result;
  }
);

const autoApproveEligibleRows = Effect.fn('batch_ai_image.autoApproveEligibleRows')(function* (
  batch_id: string,
  items: PollItem[]
) {
  const rows = yield* dbRun('batch_ai_image.db.1', (db) =>
    db.query.ai_batch_responses.findMany({
      where: eq(ai_batch_responses.batch_id, batch_id),
      columns: { custom_id: true, auto_approved: true }
    })
  );
  const auto_approved_custom_ids = new Set(
    rows.filter((row) => row.auto_approved).map((row) => row.custom_id)
  );

  return yield* Effect.forEach(
    items,
    (item) =>
      Effect.gen(function* () {
        if (!item.success || !auto_approved_custom_ids.has(item.custom_id)) return item;
        return yield* approve_connect_shloka_image_func(batch_id, item.custom_id).pipe(
          Effect.map(
            (result) =>
              ({
                ...item,
                message: `Auto-linked image ${result.uploaded_image_id} to path ${result.project_path_id} index ${result.index}`
              }) satisfies PollItem
          ),
          Effect.catch((err) =>
            Effect.succeed({
              ...item,
              message: knownErrorMessage(err, 'Auto-approve failed to link image')
            })
          )
        );
      }),
    { concurrency: 'unbounded' }
  );
});

export const poll_batch_shloka_image_gen_func = Effect.fn('poll_batch_shloka_image_gen_func')(
  function* (batch_id: string) {
    const ai_batch = yield* dbRun('batch_ai_image.db.2', (db) =>
      db.query.ai_batches.findFirst({
        where: eq(ai_batches.batch_id, batch_id),
        with: { responses: true }
      })
    );
    // Missing/empty after approve+cleanup is a terminal success, not NOT_FOUND.
    if (!ai_batch || ai_batch.responses.length === 0) {
      return {
        status: 'already_resolved' as const,
        batch_id,
        items: [],
        message: `Batch ${batch_id} already resolved or cleaned up`
      };
    }

    const db_rows = ai_batch.responses;

    if (ai_batch.output_resolved) {
      const items = yield* autoApproveEligibleRows(
        batch_id,
        db_rows.map((row) =>
          toPollItem(row.custom_id, image_batch_metadata_schema.parse(row.metadata))
        )
      );
      return {
        status: 'already_resolved',
        batch_id,
        items,
        message: buildProcessedMessage(items)
      };
    }

    const client = yield* getOpenAiClient();
    const batch = yield* Effect.tryPromise({
      try: () =>
        getAiBatchResult(client, batch_id, {
          outputs: db_rows.map((row) => ({ type: 'image' as const, custom_id: row.custom_id }))
        }),
      catch: (cause) => DatabaseError.make({ operation: 'batch_ai_image.getAiBatchResult', cause })
    });
    const batch_output_file_id = batch.output_file_id ?? null;

    if (batch.status !== 'completed') {
      const openai_status = batch.status;
      if (TERMINAL_FAILURE_STATUSES.has(openai_status)) {
        yield* dbTransaction('batch_ai_image.tx.2', async (tx) => {
          const failing = db_rows
            .filter(
              (row) => !isResponseItemProcessed(image_batch_metadata_schema.parse(row.metadata))
            )
            .map((row) => {
              const metadata = image_batch_metadata_schema.parse(row.metadata);
              return {
                custom_id: row.custom_id,
                metadata: {
                  ...metadata,
                  error: batchFailureError('batch_terminal', { openai_status })
                }
              };
            });
          await bulkFailUnprocessedBatchResponses(tx, batch_id, failing, batch_output_file_id);
          await markBatchOutputResolvedIfComplete(tx, batch_id, batch_output_file_id);
        });
        return {
          status: 'terminal_failure',
          batch_id,
          openai_status,
          message: `Batch ended with status ${openai_status}; outputs marked as failed.`
        };
      }

      return {
        status: 'pending',
        batch_id,
        openai_status,
        message: `Batch is still ${openai_status}; try again later.`
      };
    }

    const output_by_custom_id = new Map(
      [...batch.responses, ...batch.errors].map((output) => [output.custom_id, output])
    );

    // Parallelize claim → S3 upload → DB update per row (mark resolved once after).
    const items = (yield* Effect.forEach(
      db_rows,
      (row) =>
        Effect.gen(function* () {
          const row_metadata = image_batch_metadata_schema.parse(row.metadata);
          if (isResponseItemProcessed(row_metadata)) {
            return toPollItem(row.custom_id, row_metadata);
          }

          const claimed_row = yield* tryClaimBatchRow(batch_id, row.custom_id);
          if (!claimed_row) {
            const resolved_row = yield* dbRun('batch_ai_image.db.3', (db) =>
              db.query.ai_batch_responses.findFirst({
                where: and(
                  eq(ai_batch_responses.batch_id, batch_id),
                  eq(ai_batch_responses.custom_id, row.custom_id)
                )
              })
            );
            if (resolved_row) {
              const resolved_metadata = image_batch_metadata_schema.parse(resolved_row.metadata);
              if (isResponseItemProcessed(resolved_metadata)) {
                return toPollItem(resolved_row.custom_id, resolved_metadata);
              }
            }
            return null;
          }

          const metadata = image_batch_metadata_schema.parse(claimed_row.metadata);
          const output = output_by_custom_id.get(row.custom_id);

          if (!output || !output.success || output.type !== 'image' || !output.image_b64) {
            const wrote = yield* dbTransaction('batch_ai_image.tx.3', async (tx) =>
              updateBatchResponse(tx, batch_id, row.custom_id, {
                ...metadata,
                success: false,
                error: !output
                  ? batchFailureError('missing_output')
                  : batchFailureError('openai_item_failed', {
                      status_code: output.status_code,
                      message: output.error?.message,
                      code: output.error?.code ?? undefined,
                      type: output.error?.type
                    })
              })
            );
            return wrote ? { custom_id: row.custom_id, success: false } : null;
          }

          const upload_result = yield* persistImageAsset({
            project_id: metadata.project_id,
            project_path_id: metadata.project_path_id,
            path_params: metadata.path_params,
            index: metadata.index,
            image: output.image_b64,
            description: metadata.image_prompt.slice(0, 150),
            // Staging only — join is created on approve / auto-approve
            create_join: false
          }).pipe(
            Effect.map((value) => ({ ok: true as const, value })),
            Effect.catch((cause) => Effect.succeed({ ok: false as const, cause }))
          );

          if (!upload_result.ok) {
            console.error(`Batch image upload failed for ${row.custom_id}:`, upload_result.cause);
            const wrote = yield* dbTransaction('batch_ai_image.tx.4', async (tx) =>
              updateBatchResponse(tx, batch_id, row.custom_id, {
                ...metadata,
                success: false,
                error: batchFailureError('upload_failed', {
                  message: errMessage(upload_result.cause)
                })
              })
            );
            return wrote ? { custom_id: row.custom_id, success: false } : null;
          }

          const uploaded = upload_result.value;

          const persisted = yield* dbTransaction('batch_ai_image.tx.5', async (tx) =>
            updateBatchResponse(
              tx,
              batch_id,
              row.custom_id,
              {
                ...metadata,
                success: true,
                uploaded_image_id: uploaded.id
              },
              batch_output_file_id
            )
          );

          if (!persisted) {
            yield* deleteImageAssetById(uploaded.id).pipe(
              Effect.catch((err) => {
                console.error(
                  `Failed to clean up duplicate batch upload image ${uploaded.id}:`,
                  err
                );
                return Effect.void;
              })
            );
            return null;
          }

          return {
            custom_id: row.custom_id,
            success: true,
            uploaded_image_id: uploaded.id
          };
        }),
      { concurrency: 'unbounded' }
    )).filter((item): item is PollItem => item !== null);

    yield* dbTransaction('batch_ai_image.tx.6', async (tx) => {
      await markBatchOutputResolvedIfComplete(tx, batch_id, batch_output_file_id);
    });

    const resolved_items = yield* autoApproveEligibleRows(batch_id, items);
    return {
      status: 'processed',
      batch_id,
      items: resolved_items,
      message: buildProcessedMessage(resolved_items)
    };
  }
);

const assertNoUnresolvedDuplicates = Effect.fn('batch_ai_image.assertNoUnresolvedDuplicates')(
  function* (project_path_id: number, indexes: number[]) {
    const rows = yield* dbRun('batch_ai_image.ml.1', (db) =>
      db
        .select({
          metadata: ai_batch_responses.metadata,
          batch_id: ai_batch_responses.batch_id
        })
        .from(ai_batch_responses)
        .innerJoin(ai_batches, eq(ai_batch_responses.batch_id, ai_batches.batch_id))
        .where(
          and(
            eq(ai_batches.type, 'image'),
            eq(ai_batches.output_resolved, false),
            sql`(${ai_batch_responses.metadata}->>'project_path_id')::int = ${project_path_id}`
          )
        )
    );

    const busy = new Set<number>();
    for (const row of rows) {
      const meta = image_batch_metadata_schema.safeParse(row.metadata);
      if (!meta.success || meta.data.index === null) continue;
      if (indexes.includes(meta.data.index)) busy.add(meta.data.index);
    }
    if (busy.size > 0) {
      return yield* Effect.fail(
        ConflictError.make({
          message: `Unresolved batch already exists for index(es): ${[...busy]
            .sort((a, b) => a - b)
            .join(', ')}`
        })
      );
    }
  }
);

const trigger_batch_shloka_image_gen_effect = Effect.fn('trigger_batch_shloka_image_gen')(
  function* (input: z.infer<typeof trigger_batch_input_schema>) {
    const {
      auto_approved,
      project_id,
      selected_text_levels,
      image_model,
      text_model,
      project_key,
      system_prompt_template_id,
      items
    } = input;

    const { levels } = yield* get_project_info_by_id(project_id);
    const path_params = get_path_params(selected_text_levels, levels);
    if (levels > 1 && path_params.length === 0) {
      return yield* Effect.fail(BadRequestError.make({ message: 'Invalid text path selection' }));
    }
    const projectPath = yield* require_project_path_row(
      project_id,
      path_params.join(':'),
      'batch_ai_image.path.1'
    );

    const indexes = items.map((item) => item.index);
    if (new Set(indexes).size !== indexes.length) {
      return yield* Effect.fail(
        BadRequestError.make({ message: 'Duplicate indexes in batch request' })
      );
    }

    yield* assertNoUnresolvedDuplicates(projectPath.id, indexes);

    // The template id is batch-scoped: resolve once here instead of once per
    // item inside get_image_prompt_func (fail fast before any model spend).
    let system_prompt_override: string | undefined;
    let system_prompt_override_title: string | null | undefined;
    if (system_prompt_template_id != null) {
      const template = yield* dbRun('batch_ai_image.prompt_template', (db) =>
        db.query.image_system_prompt_templates.findFirst({
          where: (tbl, { eq: eqOp }) => eqOp(tbl.id, system_prompt_template_id)
        })
      );
      if (!template) {
        return yield* Effect.fail(
          NotFoundError.make({
            resource: 'system_prompt_template',
            message: 'System prompt template not found'
          })
        );
      }
      const trimmed = template.content.trim();
      if (!trimmed) {
        return yield* Effect.fail(
          BadRequestError.make({
            message: `System prompt template "${template.title}" is empty`
          })
        );
      }
      system_prompt_override = trimmed;
      system_prompt_override_title = template.title;
    }

    // Resolve prompts in parallel (use provided, else generate with selected template)
    const resolved = yield* Effect.forEach(
      items,
      (item) =>
        Effect.gen(function* () {
          let image_prompt = item.image_prompt?.trim() ?? '';
          let system_prompt_used: string | undefined;
          // Pre-supplied prompts skip generation — no template snapshot to store.
          const row_template_id =
            image_prompt.length > 0 ? undefined : (system_prompt_template_id ?? undefined);
          if (!image_prompt) {
            const prompt_input: GetImagePromptInput = {
              project_key,
              selected_text_levels,
              index: item.index,
              model: text_model
            };
            if (system_prompt_override !== undefined) {
              prompt_input.system_prompt_override = system_prompt_override;
              prompt_input.system_prompt_override_title = system_prompt_override_title;
            } else if (system_prompt_template_id != null) {
              prompt_input.system_prompt_template_id = system_prompt_template_id;
            }
            const custom_instruction = item.custom_instruction?.trim();
            if (custom_instruction) prompt_input.custom_instruction = custom_instruction;
            const generated = yield* get_image_prompt_func(prompt_input);
            if (!generated.image_prompt) {
              return yield* Effect.fail(
                BatchError.make({
                  operation: 'generate_image_prompt',
                  cause: `Failed to generate image prompt for index ${item.index}`
                })
              );
            }
            image_prompt = generated.image_prompt;
            // Default-generated rows store no snapshot (the default lives in code);
            // template rows keep id + text for provenance.
            if (row_template_id != null) system_prompt_used = generated.system_prompt_used;
          }
          return {
            index: item.index,
            image_prompt,
            system_prompt_template_id: row_template_id,
            system_prompt_used,
            custom_id: getShlokaImageBatchCustomId(project_id, path_params, item.index)
          };
        }),
      { concurrency: 'unbounded' }
    );

    const batch_requests: AiBatchInput[] = resolved.map((item) => ({
      type: 'image' as const,
      custom_id: item.custom_id,
      prompt: item.image_prompt,
      model: image_model,
      quality: 'medium' as const,
      size: '1024x1024' as const
    }));

    return yield* enqueueAiBatch({
      batch_type: 'image',
      batch_requests,
      response_rows: resolved.map((item) => {
        const metadata: ImageBatchMetadata = {
          type: 'shloka-image' as const,
          project_id,
          project_path_id: projectPath.id,
          path_params,
          index: item.index,
          image_prompt: item.image_prompt
        };
        if (item.system_prompt_template_id != null) {
          metadata.system_prompt_template_id = item.system_prompt_template_id;
        }
        if (item.system_prompt_used != null) {
          metadata.system_prompt_used = item.system_prompt_used;
        }
        return { custom_id: item.custom_id, auto_approved, metadata };
      })
    });
  }
);

const trigger_batch_shloka_image_gen_route = protectedAdminProcedure
  .input(trigger_batch_input_schema)
  .mutation(({ input }) => runTrpcEffect(trigger_batch_shloka_image_gen_effect(input)));

const DEFAULT_RETRY_IMAGE_MODEL = available_image_models_schema.parse('gpt-image-2');

export const retry_failed_shloka_image_batch_func = Effect.fn(
  'retry_failed_shloka_image_batch_func'
)(function* (source_batch_id: string) {
  type ParsedRow = {
    custom_id: string;
    auto_approved: boolean;
    metadata: ImageBatchMetadata;
  };

  const claimed = yield* catchDatabaseKnownCause(
    claimBatchForRetry({
      batch_id: source_batch_id,
      batch_type: 'image',
      validateAndMap: (batch, responses) => {
        const parsed_rows: ParsedRow[] = [];
        for (const row of responses) {
          const parsed = image_batch_metadata_schema.safeParse(row.metadata);
          if (!parsed.success) {
            throw BadRequestError.make({
              message: `Cannot retry batch: response ${row.custom_id} has invalid metadata`
            });
          }
          parsed_rows.push({
            custom_id: row.custom_id,
            auto_approved: row.auto_approved,
            metadata: parsed.data
          });
        }

        const gate = validateFullyFailedBatchForRetry({
          batch: { output_resolved: batch.output_resolved, responses: parsed_rows }
        });
        if (!gate.ok) throwGateError(gate);

        const orphan_indexes = parsed_rows.filter((row) => row.metadata.index === null);
        if (orphan_indexes.length > 0) {
          throw BadRequestError.make({
            message: `Cannot retry ${orphan_indexes.length} item(s) with missing text index (source row was deleted/orphaned)`
          });
        }

        return { parsed_rows };
      }
    })
  );

  const { parsed_rows } = claimed.mapped;
  const image_ids = parsed_rows.flatMap((row) =>
    row.metadata.uploaded_image_id !== undefined ? [row.metadata.uploaded_image_id] : []
  );

  const finalize = Effect.gen(function* () {
    // Conflict-check live indexes after claim (rolled back via release on failure).
    const by_path = new Map<number, typeof parsed_rows>();
    for (const row of parsed_rows) {
      const list = by_path.get(row.metadata.project_path_id) ?? [];
      list.push(row);
      by_path.set(row.metadata.project_path_id, list);
    }
    for (const [project_path_id, rows] of by_path) {
      yield* assertNoUnresolvedDuplicates(
        project_path_id,
        rows.map((row) => row.metadata.index!)
      );
    }

    const resolved = parsed_rows.map((row) => {
      const metadata = freshImageRetryMetadata(row.metadata);
      return {
        auto_approved: row.auto_approved,
        metadata,
        custom_id: getShlokaImageBatchCustomId(
          metadata.project_id,
          metadata.path_params,
          metadata.index!
        )
      };
    });

    const batch_requests: AiBatchInput[] = resolved.map((item) => ({
      type: 'image' as const,
      custom_id: item.custom_id,
      prompt: item.metadata.image_prompt,
      model: DEFAULT_RETRY_IMAGE_MODEL,
      quality: 'medium' as const,
      size: '1024x1024' as const
    }));

    const created = yield* enqueueAiBatch({
      batch_type: 'image',
      batch_requests,
      response_rows: resolved.map((item) => ({
        custom_id: item.custom_id,
        auto_approved: item.auto_approved,
        metadata: item.metadata
      }))
    });

    const source_cleaned = yield* discardAiBatchEntirely(source_batch_id).pipe(
      Effect.map(() => true),
      Effect.catch((err) => {
        console.error(`Failed to clean up source image batch ${source_batch_id} after retry:`, err);
        return Effect.succeed(false);
      })
    );

    for (const image_id of image_ids) {
      yield* deleteImageAssetById(image_id).pipe(
        Effect.catch((err) => {
          console.error(`Failed to delete staged image ${image_id} after retry:`, err);
          return Effect.void;
        })
      );
    }

    return {
      ...created,
      source_batch_id,
      source_cleaned
    };
  });

  return yield* finalize.pipe(
    Effect.catch((err) =>
      Effect.gen(function* () {
        yield* releaseBatchRetryClaim(source_batch_id).pipe(
          Effect.catch((release_err) => {
            console.error(
              `Failed to release retry claim for image batch ${source_batch_id}:`,
              release_err
            );
            return Effect.void;
          })
        );
        for (const image_id of image_ids) {
          yield* deleteImageAssetById(image_id).pipe(
            Effect.catch((cleanup_err) => {
              console.error(
                `Failed to delete staged image ${image_id} after failed retry enqueue:`,
                cleanup_err
              );
              return Effect.void;
            })
          );
        }
        return yield* Effect.fail(err);
      })
    )
  );
});

const poll_batch_shloka_image_gen_route = protectedAdminProcedure
  .input(z.object({ batch_id: z.string() }))
  .mutation(({ input: { batch_id } }) => runTrpcEffect(poll_batch_shloka_image_gen_func(batch_id)));

const retry_failed_shloka_image_batch_route = protectedAdminProcedure
  .input(z.object({ batch_id: z.string() }))
  .mutation(({ input: { batch_id } }) =>
    runTrpcEffect(retry_failed_shloka_image_batch_func(batch_id))
  );

const approve_shloka_image_route = protectedAdminProcedure
  .input(z.object({ batch_id: z.string(), custom_id: z.string() }))
  .mutation(({ input }) =>
    runTrpcEffect(approve_connect_shloka_image_func(input.batch_id, input.custom_id))
  );

const discard_shloka_image_batch_response_route = protectedAdminProcedure
  .input(z.object({ batch_id: z.string(), custom_id: z.string() }))
  .mutation(({ input: { batch_id, custom_id } }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        const row = yield* dbRun('batch_ai_image.db.4', (db) =>
          db.query.ai_batch_responses.findFirst({
            where: and(
              eq(ai_batch_responses.batch_id, batch_id),
              eq(ai_batch_responses.custom_id, custom_id)
            )
          })
        );
        if (!row) {
          return yield* Effect.fail(
            NotFoundError.make({
              resource: 'ai_batch_response',
              message: 'Batch response not found'
            })
          );
        }
        const metadata = image_batch_metadata_schema.parse(row.metadata);
        let deleted_image_id: number | null = null;
        if (metadata.uploaded_image_id !== undefined) {
          yield* deleteImageAssetById(metadata.uploaded_image_id);
          deleted_image_id = metadata.uploaded_image_id;
        }
        yield* dbRun('batch_ai_image.ml.2', async (db) => {
          await db
            .delete(ai_batch_responses)
            .where(
              and(
                eq(ai_batch_responses.batch_id, batch_id),
                eq(ai_batch_responses.custom_id, custom_id)
              )
            );
        });
        yield* enqueueBackground(() =>
          runServerEffect(scheduleOpenAiBatchCleanup(batch_id)).catch((err) => {
            console.error('[batch_ai_image] cleanup schedule failed', batch_id, err);
          })
        );
        return {
          success: true as const,
          deleted_image_id,
          project_path_id: metadata.project_path_id,
          index: metadata.index
        };
      })
    )
  );

const discard_shloka_image_batch_route = protectedAdminProcedure
  .input(z.object({ batch_id: z.string() }))
  .mutation(({ input: { batch_id } }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        const batch = yield* dbRun('batch_ai_image.db.5', (db) =>
          db.query.ai_batches.findFirst({
            where: and(eq(ai_batches.batch_id, batch_id), eq(ai_batches.type, 'image')),
            with: { responses: true }
          })
        );
        if (!batch) {
          return yield* Effect.fail(
            NotFoundError.make({ resource: 'batch', message: 'Batch not found' })
          );
        }

        // Collect asset ids first, remove DB+OpenAI next, then best-effort asset cleanup.
        // Reversing that left orphaned batch rows when asset deletes failed mid-loop.
        const image_ids = batch.responses.flatMap((row) => {
          const metadata = image_batch_metadata_schema.parse(row.metadata);
          return metadata.uploaded_image_id !== undefined ? [metadata.uploaded_image_id] : [];
        });

        const discarded = yield* discardAiBatchEntirely(batch_id);
        if (!discarded) {
          return yield* Effect.fail(
            NotFoundError.make({ resource: 'batch', message: 'Batch not found' })
          );
        }

        const deleted_image_ids: number[] = [];
        for (const image_id of image_ids) {
          yield* deleteImageAssetById(image_id).pipe(
            Effect.map(() => {
              deleted_image_ids.push(image_id);
            }),
            Effect.catch((err) => {
              console.error(`Failed to delete staged image ${image_id} after batch discard:`, err);
              return Effect.void;
            })
          );
        }

        return {
          success: true as const,
          deleted_response_count: batch.responses.length,
          deleted_image_ids
        };
      })
    )
  );

type EnrichedBatchItem = {
  batch_id: string;
  custom_id: string;
  output_resolved: boolean;
  auto_approved: boolean;
  metadata: ImageBatchMetadata;
  project_id: number;
  project_key: string | null;
  project_name: string | null;
  project_path_id: number;
  path: string | null;
  index: number | null;
  shloka_num: number | null;
  image_asset: {
    id: number;
    s3_key: string;
    url: string;
    width: number;
    height: number;
    description: string | null;
  } | null;
  status: ReturnType<typeof deriveImageBatchUiStatus>;
  openai_batch_url: string;
};

const enrichBatchRows = Effect.fn('batch_ai_image.enrichBatchRows')(function* (
  rows: {
    batch_id: string;
    custom_id: string;
    output_resolved: boolean;
    auto_approved: boolean;
    metadata: ImageBatchMetadata;
  }[]
) {
  const project_ids = new Set<number>();
  const path_ids = new Set<number>();
  const image_ids = new Set<number>();
  for (const row of rows) {
    project_ids.add(row.metadata.project_id);
    path_ids.add(row.metadata.project_path_id);
    if (row.metadata.uploaded_image_id !== undefined) {
      image_ids.add(row.metadata.uploaded_image_id);
    }
  }

  const [project_rows, path_rows, assets, text_rows] = yield* Effect.all(
    [
      project_ids.size
        ? dbRun('batch_ai_image.bare.1', (db) =>
            db.query.projects.findMany({
              columns: { id: true, key: true, name: true },
              where: inArray(projects.id, [...project_ids])
            })
          )
        : Effect.succeed<{ id: number; key: string; name: string }[]>([]),
      path_ids.size
        ? dbRun('batch_ai_image.bare.2', (db) =>
            db.query.project_paths.findMany({
              columns: { id: true, path: true },
              where: inArray(project_paths.id, [...path_ids])
            })
          )
        : Effect.succeed<{ id: number; path: string }[]>([]),
      image_ids.size
        ? dbRun('batch_ai_image.bare.3', (db) =>
            db.query.image_assets.findMany({
              columns: {
                id: true,
                s3_key: true,
                width: true,
                height: true,
                description: true
              },
              where: inArray(image_assets.id, [...image_ids])
            })
          )
        : Effect.succeed<
            {
              id: number;
              s3_key: string;
              width: number;
              height: number;
              description: string | null;
            }[]
          >([]),
      path_ids.size
        ? dbRun('batch_ai_image.ternary.1', (db) =>
            db
              .select({
                project_path_id: texts.project_path_id,
                index: texts.index,
                shloka_num: texts.shloka_num
              })
              .from(texts)
              .where(inArray(texts.project_path_id, [...path_ids]))
          )
        : Effect.succeed<{ project_path_id: number; index: number; shloka_num: number | null }[]>(
            []
          )
    ],
    { concurrency: 'unbounded' }
  );

  const project_by_id = new Map(project_rows.map((p) => [p.id, p]));
  const path_by_id = new Map(path_rows.map((p) => [p.id, p]));
  const asset_by_id = new Map(assets.map((a) => [a.id, a]));
  const shloka_by_key = new Map(
    text_rows.map((t) => [`${t.project_path_id}:${t.index}`, t.shloka_num] as const)
  );

  return rows.map((row) => {
    const metadata = image_batch_metadata_schema.parse(row.metadata);
    const project = project_by_id.get(metadata.project_id);
    const path_row = path_by_id.get(metadata.project_path_id);
    const asset =
      metadata.uploaded_image_id !== undefined
        ? (asset_by_id.get(metadata.uploaded_image_id) ?? null)
        : null;
    return {
      batch_id: row.batch_id,
      custom_id: row.custom_id,
      output_resolved: row.output_resolved,
      auto_approved: row.auto_approved,
      metadata,
      project_id: metadata.project_id,
      project_key: project?.key ?? null,
      project_name: project?.name ?? null,
      project_path_id: metadata.project_path_id,
      path: path_row?.path ?? metadata.path_params.join(':'),
      index: metadata.index,
      shloka_num:
        metadata.index === null
          ? null
          : (shloka_by_key.get(`${metadata.project_path_id}:${metadata.index}`) ?? null),
      image_asset: asset
        ? {
            id: asset.id,
            s3_key: asset.s3_key,
            url: getCDNUrlSync(asset.s3_key),
            width: asset.width,
            height: asset.height,
            description: asset.description
          }
        : null,
      status: deriveImageBatchUiStatus(row.output_resolved, metadata, row.auto_approved),
      openai_batch_url: `https://platform.openai.com/batches/${row.batch_id}`
    } satisfies EnrichedBatchItem;
  });
});

const get_shloka_image_batch_status_route = protectedAdminProcedure
  .input(
    z.object({
      project_id: z.int(),
      selected_text_levels: z.array(z.int().nullable()),
      index: z.int().min(0).optional()
    })
  )
  .query(({ input }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        const { levels } = yield* get_project_info_by_id(input.project_id);
        const path_params = get_path_params(input.selected_text_levels, levels);
        if (levels > 1 && path_params.length === 0) return null;
        const projectPath = yield* require_project_path_row(
          input.project_id,
          path_params.join(':'),
          'batch_ai_image.path.2'
        );

        const rows = yield* dbRun('batch_ai_image.ml.3', (db) =>
          db
            .select({
              batch_id: ai_batch_responses.batch_id,
              custom_id: ai_batch_responses.custom_id,
              output_resolved: ai_batches.output_resolved,
              auto_approved: ai_batch_responses.auto_approved,
              metadata: ai_batch_responses.metadata
            })
            .from(ai_batch_responses)
            .innerJoin(ai_batches, eq(ai_batch_responses.batch_id, ai_batches.batch_id))
            .where(
              and(
                eq(ai_batches.type, 'image'),
                sql`(${ai_batch_responses.metadata}->>'project_path_id')::int = ${projectPath.id}`
              )
            )
        );

        const filtered = rows
          .map((row) => ({
            ...row,
            metadata: image_batch_metadata_schema.parse(row.metadata)
          }))
          .filter((row) => {
            if (input.index === undefined) return true;
            return row.metadata.index === input.index;
          });
        if (filtered.length === 0) return null;

        const active_row =
          filtered.find((row) => !row.output_resolved) ??
          filtered.find(
            (row) =>
              row.output_resolved &&
              row.metadata.success === true &&
              row.metadata.uploaded_image_id !== undefined &&
              row.auto_approved
          ) ??
          filtered.find(
            (row) =>
              row.output_resolved &&
              row.metadata.success === true &&
              row.metadata.uploaded_image_id !== undefined &&
              !row.auto_approved
          ) ??
          filtered[filtered.length - 1]!;

        const [enriched] = yield* enrichBatchRows([active_row]);
        return enriched ?? null;
      })
    )
  );

const get_batch_manager_groups_route = protectedAdminProcedure
  .input(
    z
      .object({
        project_id: z.int().optional(),
        project_path_id: z.int().optional()
      })
      .optional()
  )
  .query(({ input }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        const batches = yield* dbRun('batch_ai_image.db.6', (db) =>
          db.query.ai_batches.findMany({
            where: eq(ai_batches.type, 'image'),
            orderBy: [desc(ai_batches.batch_id)],
            with: { responses: true }
          })
        );

        let rows = batches.flatMap((batch) =>
          batch.responses.map((response) => ({
            batch_id: batch.batch_id,
            custom_id: response.custom_id,
            output_resolved: batch.output_resolved,
            auto_approved: response.auto_approved,
            metadata: image_batch_metadata_schema.parse(response.metadata)
          }))
        );

        if (input?.project_id !== undefined) {
          rows = rows.filter((row) => row.metadata.project_id === input.project_id);
        }
        if (input?.project_path_id !== undefined) {
          rows = rows.filter((row) => row.metadata.project_path_id === input.project_path_id);
        }

        const enriched = yield* enrichBatchRows(rows);
        const groups = new Map<
          string,
          { batch_id: string; output_resolved: boolean; items: EnrichedBatchItem[] }
        >();
        for (const item of enriched) {
          const existing = groups.get(item.batch_id);
          if (existing) existing.items.push(item);
          else
            groups.set(item.batch_id, {
              batch_id: item.batch_id,
              output_resolved: item.output_resolved,
              items: [item]
            });
        }

        return [...groups.values()].map((group) => {
          const counts = { pending: 0, ready: 0, failed: 0, auto_approved: 0 };
          for (const item of group.items) {
            if (item.status === 'processing') counts.pending++;
            else if (item.status === 'ready_for_review' || item.status === 'auto_applying')
              counts.ready++;
            else if (item.status === 'failed') counts.failed++;
            if (item.auto_approved) counts.auto_approved++;
          }
          return {
            ...group,
            counts,
            openai_batch_url: `https://platform.openai.com/batches/${group.batch_id}`
          };
        });
      })
    )
  );

export const batch_ai_router = t.router({
  trigger_batch_shloka_image_gen: trigger_batch_shloka_image_gen_route,
  poll_batch_shloka_image_gen: poll_batch_shloka_image_gen_route,
  retry_failed_shloka_image_batch: retry_failed_shloka_image_batch_route,
  approve_shloka_image: approve_shloka_image_route,
  discard_shloka_image_batch_response: discard_shloka_image_batch_response_route,
  discard_shloka_image_batch: discard_shloka_image_batch_route,
  get_shloka_image_batch_status: get_shloka_image_batch_status_route,
  get_batch_manager_groups: get_batch_manager_groups_route,
  trigger_batch_text_translation,
  poll_batch_text_translation,
  approve_text_translation,
  discard_text_translation_batch_response,
  discard_text_translation_batch,
  retry_failed_text_translation_batch,
  get_text_translation_batch_status,
  list_batch_translation_targets
});
