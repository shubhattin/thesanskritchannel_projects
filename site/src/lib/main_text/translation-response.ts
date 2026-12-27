import { z } from 'zod/mini';

const schema = z.compile(
  z.object({
    translation: z.nullable(z.record(z.number(), z.string()))
  })
);

type JsonBody = Awaited<ReturnType<Response['json']>>;

/** Validates a `/api/get_trans` body. Imported on demand, so Zod stays out of the text pages. */
export const parse_translation_response = (body: JsonBody) => schema.parse(body).translation;
