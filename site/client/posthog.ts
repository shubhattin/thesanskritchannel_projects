/** PostHog (production only, when a key is configured). Port of `Posthog.svelte`. */
import { posthogErrorTrackingConfig } from '../../app/src/lib/posthog_client';

export async function init_posthog() {
  const key = document.querySelector<HTMLMetaElement>('meta[name="tsc-posthog-key"]')?.content;
  if (!key) return;
  const api_host = document.querySelector<HTMLMetaElement>('meta[name="tsc-posthog-url"]')?.content;
  const posthog = (await import('posthog-js')).default;
  posthog.init(key, {
    api_host: api_host || 'https://us.i.posthog.com',
    defaults: '2025-11-30',
    person_profiles: 'identified_only',
    ...posthogErrorTrackingConfig()
  });
}
