/** Small HTTP helpers: JSON answers, errors in plain words, and reading a bounded JSON body. */

/** An error the page may see as it is (`{ error }` with this status). */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const JSON_TYPE = 'application/json; charset=utf-8';

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return jsonText(JSON.stringify(body), status, headers);
}

/** JSON that is already text (stored answers): passed through, never parsed again. */
export function jsonText(text: string, status = 200, headers: HeadersInit = {}): Response {
  const h = new Headers(headers);
  h.set('Content-Type', JSON_TYPE);
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'no-store');
  return new Response(text, { status, headers: h });
}

export const error = (status: number, message: string, extra: Record<string, unknown> = {}) => json({ error: message, ...extra }, status);

/**
 * Fields added to a JSON object that is already text, without parsing it: `{"a":1}` + {b:2} →
 * `{"a":1,"b":2}`. A key the text already has is given again at the end, and JSON.parse keeps the
 * last one, so the added value wins (used to overlay `track`, `job`, `checks` on stored answers).
 */
export function withFields(objText: string, fields: Record<string, unknown>): string {
  const end = objText.lastIndexOf('}');
  if (end < 0) throw new Error('not a JSON object');
  const extra = Object.entries(fields)
    .map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v ?? null)}`)
    .join(',');
  if (!extra) return objText;
  const head = objText.slice(0, end).trimEnd();
  const empty = head.endsWith('{');
  return `${head}${empty ? '' : ','}${extra}}`;
}

/** One more field whose value is JSON text already: neither is parsed. */
export const withText = (objText: string, key: string, value: string) => `${withFields(objText, { [key]: 0 }).slice(0, -2)}${value}}`;

/**
 * A JSON body, at most `max` bytes, never more buffered: Content-Length is required (411) and
 * checked (413), and the stream is read only up to `max` bytes (cancelled past that, 413).
 */
export async function readJson(req: Request, max = 20_000): Promise<unknown> {
  const raw = req.headers.get('content-length');
  const declared = Number(raw);
  if (raw === null || raw.trim() === '' || !Number.isFinite(declared) || declared < 0) throw new ApiError(411, 'the request’s size is missing (Content-Length)');
  if (declared > max) throw new ApiError(413, 'that request is too large');
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        throw new ApiError(413, 'that request is too large');
      }
      chunks.push(value);
    }
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ApiError(400, 'expected a JSON body', { field: 'body', errors: [{ field: 'body', error: 'expected a JSON body' }] });
  }
}

export function hex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export const randomHex = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
