import { Effect } from 'effect';
import { and, eq } from 'drizzle-orm';
import { user_app_scope_join } from '~/db/schema';
import { dbRun } from '~/effect/database';
import type { AppScopeEnum } from '~/state/data_types';

/** Whether the user holds `scope_name`. Fails closed (`false`) on DB errors; callers skip it for admins. */
export const get_user_app_scope_status = (user_id: string, scope_name: AppScopeEnum) =>
  dbRun('user.app_scope.status', (db) =>
    db
      .select({ scope: user_app_scope_join.scope })
      .from(user_app_scope_join)
      .where(
        and(eq(user_app_scope_join.user_id, user_id), eq(user_app_scope_join.scope, scope_name))
      )
      .limit(1)
  ).pipe(
    Effect.map((rows) => rows.length > 0),
    Effect.orElseSucceed(() => false)
  );

export const list_user_app_scopes = (user_id: string) =>
  dbRun('user.app_scope.list', (db) =>
    db
      .select({ scope: user_app_scope_join.scope })
      .from(user_app_scope_join)
      .where(eq(user_app_scope_join.user_id, user_id))
  ).pipe(Effect.map((rows) => rows.map((row) => row.scope)));
