import { Effect } from 'effect';
import { z } from 'zod';
import { protectedAdminProcedure, protectedProcedure, t } from '../trpc_init';
import { delay_dev } from '~/tools/delay';
import { user_app_scope_join, user_project_join, user_project_language_join } from '~/db/schema';
import { and, eq } from 'drizzle-orm';
import { get_languages_for_project_user } from './project/project';
import { APP_SCOPE_ID_PROJECT_PORTAL } from '~/state/app_scopes';
import { APP_SCOPES_ENUM, type AppScopeEnum } from '~/state/data_types';
import {
  get_user_app_scope_status,
  list_user_app_scopes
} from '~/utils/auth/app_scope_utils.server';
import { runTrpcEffect } from '~/effect/app_runtime.server';
import { dbRun, dbTransaction } from '~/effect/database';

type UserScopes = { scopes: AppScopeEnum[] };

/** Empty scope list for callers without admin rights. */
const noScopes = (): UserScopes => ({ scopes: [] });

const get_user_info_route = protectedProcedure
  .input(z.object({ user_id: z.string() }))
  .query(({ input: { user_id }, ctx: { user } }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          await delay_dev(550);
        });

        if (user.role !== 'admin' && user.id !== user_id) {
          return { projects: [], current_app_scope: false };
        }

        const projects_info = yield* dbRun('user.info.projects', (db) =>
          db
            .select({
              project_id: user_project_join.project_id
            })
            .from(user_project_join)
            .where(eq(user_project_join.user_id, user_id))
        );

        const projects = yield* Effect.forEach(
          projects_info,
          (project_info) =>
            Effect.gen(function* () {
              const languages = yield* get_languages_for_project_user(
                user_id,
                project_info.project_id
              );
              return {
                ...project_info,
                langugae_ids: languages.map((lang) => lang.lang_id)
              };
            }),
          { concurrency: 'unbounded' }
        ).pipe(Effect.orElseSucceed(() => []));

        return { projects };
      })
    )
  );

const remove_user_from_app_scope_route = protectedAdminProcedure
  .input(
    z.object({
      user_id: z.string(),
      scope: APP_SCOPES_ENUM
    })
  )
  .mutation(({ input: { user_id, scope } }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        // One transaction so the scope and its project/language grants go together.
        yield* dbTransaction('user.remove_app_scope', async (tx) => {
          await tx
            .delete(user_app_scope_join)
            .where(
              and(eq(user_app_scope_join.user_id, user_id), eq(user_app_scope_join.scope, scope))
            );
          if (scope === APP_SCOPE_ID_PROJECT_PORTAL) {
            await tx.delete(user_project_join).where(eq(user_project_join.user_id, user_id));
            await tx
              .delete(user_project_language_join)
              .where(eq(user_project_language_join.user_id, user_id));
          }
        });
        return { success: true };
      })
    )
  );

const add_user_to_app_scope_route = protectedAdminProcedure
  .input(z.object({ user_id: z.string(), scope: APP_SCOPES_ENUM }))
  .mutation(({ input: { user_id, scope } }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        yield* dbRun('user.add_app_scope', (db) =>
          db.insert(user_app_scope_join).values({ user_id, scope }).onConflictDoNothing()
        );
        return { success: true };
      })
    )
  );

const get_user_app_scope_status_route = protectedProcedure
  .input(z.object({ user_id: z.string(), scope_name: APP_SCOPES_ENUM }))
  .query(async ({ input: { user_id, scope_name }, ctx: { user } }) => {
    if (user.role !== 'admin' && user.id !== user_id) return false;
    return await runTrpcEffect(get_user_app_scope_status(user_id, scope_name));
  });

const list_user_app_scopes_route = protectedProcedure
  // for both admin users and self only
  .input(z.object({ user_id: z.string() }))
  .query(({ input: { user_id }, ctx: { user } }) =>
    runTrpcEffect(
      Effect.gen(function* () {
        if (user.role !== 'admin' && user.id !== user_id) {
          return noScopes();
        }
        const scopes = yield* list_user_app_scopes(user_id);
        return { scopes } satisfies UserScopes;
      })
    )
  );

export const user_router = t.router({
  user_info: get_user_info_route,
  remove_user_from_app_scope: remove_user_from_app_scope_route,
  add_user_to_app_scope: add_user_to_app_scope_route,
  get_user_app_scope_status: get_user_app_scope_status_route,
  list_user_app_scopes: list_user_app_scopes_route
});
