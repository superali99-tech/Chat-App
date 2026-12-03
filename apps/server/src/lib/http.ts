import { z, ZodType } from 'zod';

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public details?: unknown,
  ) {
    super(message ?? code);
  }
}

export const badRequest = (code = 'bad_request', message?: string, details?: unknown) => new HttpError(400, code, message, details);
export const unauthorized = (code = 'unauthorized', message?: string) => new HttpError(401, code, message);
export const forbidden = (code = 'forbidden', message?: string) => new HttpError(403, code, message);
export const notFound = (code = 'not_found', message?: string) => new HttpError(404, code, message);
export const conflict = (code = 'conflict', message?: string, details?: unknown) => new HttpError(409, code, message, details);
export const tooMany = (code = 'rate_limited', message?: string) => new HttpError(429, code, message);
export const unavailable = (code = 'unavailable', message?: string) => new HttpError(503, code, message);

export function parse<T extends ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw badRequest('validation_error', r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), r.error.issues);
  }
  return r.data;
}

export const uuid = z.string().uuid();
export const idParam = z.object({ id: z.string().uuid() });

/** Unicode-aware trimming and length check for user visible names */
export const name = (max = 100) => z.string().trim().min(1).max(max);
