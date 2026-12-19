import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { protected_admin_route_check } from '~/api/api_init';
import { MAX_TRANSCRIBE_BYTES, transcribeAudio } from '~/agents/server/transcribe';
import { runRouteEffect, runServerEffect } from '~/effect/app_runtime.server';

/** Voice input for the agent chat: multipart `audio` (WAV) → `{ text }`. */
export const POST: RequestHandler = async ({ request, url }) => {
  // Cookie auth: reject cross-site posts outright.
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) throw error(403, 'Cross-site request rejected');

  const user = await runServerEffect(protected_admin_route_check(request.headers));
  if (!user) throw error(401, 'UNAUTHORIZED');

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_TRANSCRIBE_BYTES) {
    return Response.json({ error: 'Recording is too long' }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const audio = form?.get('audio');
  if (!(audio instanceof Blob) || audio.size === 0) {
    return Response.json({ error: 'No audio' }, { status: 400 });
  }
  if (audio.size > MAX_TRANSCRIBE_BYTES) {
    return Response.json({ error: 'Recording is too long' }, { status: 413 });
  }

  return runRouteEffect(transcribeAudio(audio));
};
