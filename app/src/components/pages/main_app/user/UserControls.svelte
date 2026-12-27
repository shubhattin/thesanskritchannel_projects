<script lang="ts">
  import Icon from '~/tools/Icon.svelte';
  import { LuRefreshCw } from 'svelte-icons-pack/lu';
  import { RiUserFacesAdminLine } from 'svelte-icons-pack/ri';
  import { BiLogOut } from 'svelte-icons-pack/bi';
  import { AiOutlineUser } from 'svelte-icons-pack/ai';
  import { LanguageIcon } from '~/components/icons';
  import { editing_mode, project_state } from '~/state/main_app/state.svelte';
  import { createQuery } from '@tanstack/svelte-query';
  import { user_project_info_q_options } from '~/state/main_app/data.svelte';
  import { VscAccount } from 'svelte-icons-pack/vsc';
  import { OiLinkExternal16, OiSync16 } from 'svelte-icons-pack/oi';
  import { signOut, useSession } from '~/lib/auth-client';
  import ConfirmModal from '~/components/PopoverModals/ConfirmModal.svelte';
  import * as Popover from '$lib/components/ui/popover';
  import { get_lang_from_id } from '~/state/lang_list';
  import { useTRPC } from '~/api/client';
  import { cn } from '$lib/utils';
  import { Skeleton } from '$lib/components/ui/skeleton';
  import { goto } from '$app/navigation';
  import { APP_SCOPE_IDENTIFIERS, APP_SCOPE_ID_PROJECT_PORTAL } from '~/state/app_scopes';
  import type { AppScopeEnum } from '~/state/data_types';

  let {
    currentpage = 'home'
  }: {
    currentpage?: AppScopeEnum | 'home';
  } = $props();

  const session = useSession();
  const trpc = useTRPC();

  let user_info = $derived($session.data?.user);

  const user_project_info_q = createQuery(() =>
    user_project_info_q_options($session.data?.user?.id, $project_state)
  );

  const user_scopes_q = createQuery(() =>
    trpc.user.list_user_app_scopes.queryOptions({ user_id: user_info?.id ?? '' })
  );

  const has_projects_portal_scope = $derived(
    user_scopes_q.isSuccess && user_scopes_q.data.scopes.includes(APP_SCOPE_ID_PROJECT_PORTAL)
  );

  const show_projects_scope_info = $derived(
    currentpage === APP_SCOPE_ID_PROJECT_PORTAL && user_info?.role !== 'admin'
  );

  const log_out = () => {
    signOut().then(() => {
      goto('/');
    });
    user_popover_status = false;
  };

  let user_popover_status = $state(false);
</script>

<Popover.Root bind:open={user_popover_status}>
  <Popover.Trigger class="p-0">
    <Icon class="text-2xl hover:text-muted-foreground sm:text-[1.78rem]" src={VscAccount} />
  </Popover.Trigger>
  <Popover.Content side="left" align="start" class="w-auto space-y-2 p-2">
    {#if user_info}
      <div class="space-y-1 p-1 select-none sm:space-y-1">
        <div class="space-x-1.5 sm:space-x-2">
          <span class="text-center text-base font-bold">
            {#if user_info.role === 'admin'}
              <Icon class="-mt-1 text-2xl" src={RiUserFacesAdminLine} />
            {:else}
              <Icon class="-mt-1 text-2xl" src={AiOutlineUser} />
            {/if}
            {user_info.name}
          </span>
          <a
            class="inline-block p-0 hover:text-blue-600 dark:hover:text-blue-500"
            href="/user"
            title="Account Settings"
          >
            <Icon src={OiLinkExternal16} class="text-xl" />
          </a>
        </div>
        <div class="mb-2">
          <ConfirmModal
            popup_state={false}
            close_on_confirm={true}
            confirm_func={log_out}
            title="Are you Sure to Log Out ?"
            button_pos="left"
          >
            <button
              disabled={$editing_mode !== 'none'}
              class="flex items-center gap-1 rounded-md bg-destructive px-2 py-0.5 pb-0.5 pl-1 text-sm font-bold text-destructive-foreground sm:text-base"
            >
              <Icon class="text-2xl" src={BiLogOut} />
              <span>Logout</span>
            </button>
          </ConfirmModal>
        </div>
        {#if show_projects_scope_info}
          <button
            class={cn(
              'mb-1 block p-0 text-sm outline-none select-none hover:text-muted-foreground',
              user_project_info_q.isFetching && 'animate-spin'
            )}
            onclick={() => {
              user_project_info_q.refetch();
            }}
            disabled={user_project_info_q.isFetching}
          >
            <Icon src={LuRefreshCw} class="text-lg" />
          </button>
          {#if user_scopes_q.isFetching || user_project_info_q.isFetching}
            <Skeleton class="h-5 w-full bg-muted" />
          {:else if user_scopes_q.isSuccess && has_projects_portal_scope && user_project_info_q.isSuccess}
            {@const langs = user_project_info_q.data.languages!}
            {#if langs && langs.length > 0}
              <div>
                <Icon class="text-xl" src={LanguageIcon} /> :
                <span class="text-sm text-muted-foreground">
                  {langs.map((l) => get_lang_from_id(l.lang_id)).join(', ')}
                </span>
              </div>
            {:else}
              <div class="text-sm text-amber-600 dark:text-amber-500">No languages assigned</div>
            {/if}
          {:else if user_scopes_q.isSuccess && !has_projects_portal_scope}
            <div class="text-sm text-amber-600 dark:text-amber-500">
              Your account is not added to {APP_SCOPE_IDENTIFIERS[APP_SCOPE_ID_PROJECT_PORTAL]} scope
              by Admin
            </div>
          {/if}
        {/if}
      </div>
    {/if}
  </Popover.Content>
</Popover.Root>
