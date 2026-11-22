/** The Worker's bindings, vars and secrets (wrangler.jsonc; secrets via `wrangler secret put`). */
export interface Env {
  DB: D1Database;
  /** Public media bucket (served from MEDIA_BASE). */
  MEDIA: R2Bucket;
  /** Private bucket for uploads (never public). */
  UPLOADS: R2Bucket;
  ASSETS: Fetcher;
  MEDIA_BASE: string;
  APP_ORIGIN: string;
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET?: string;
  SESSION_SECRET?: string;
  RUNNER_TOKEN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ADMIN_EMAILS?: string;
}
