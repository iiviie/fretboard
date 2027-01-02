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
  /** "on" lets visitors upload audio files for a request. Off unless set: an upload is a stranger's file opened by the runner. */
  ALLOW_UPLOADS?: string;

  /**
   * "on" takes a song by its names alone, one no site's tab is given for: its chords are worked out by ear
   * (docs/deploy.md, "Any song"). Off unless set: such songs are made only where the container of wrangler.songs.jsonc is.
   */
  ANY_SONG?: string;

  /**
   * "on" offers to hear a visitor's own sound file in their own browser (docs/deploy.md, "Songs from your own files"): nothing of it comes here.
   * Off unless set, and unless EAR_NETS says where the browser finds the networks: the address of their folder, with its last slash.
   */
  HEAR_FILES?: string;
  EAR_NETS?: string;

  /**
   * "on" lets Fretboard read that site's tabs (server/sources.ts `useSites`). Ultimate Guitar and
   * Songsterr decline to be read by programs: off unless set. flat.io answers: on unless set.
   */
  READ_ULTIMATE_GUITAR?: string;
  READ_SONGSTERR?: string;
  READ_FLAT?: string;

  /* Tabs from videos (docs/video-tabs.md). Read through videoRules (worker/videoLimits.ts), which has the defaults. */

  /** "on" takes videos. Off unless set: reading one costs money. */
  ALLOW_VIDEOS?: string;
  VIDEO_MAX_MB?: string;
  VIDEO_MAX_SEC?: string;
  /** Videos a day: from one session, from one address, from everyone. */
  VIDEOS_PER_DAY?: string;
  VIDEOS_PER_DAY_ADDRESS?: string;
  VIDEOS_PER_DAY_ALL?: string;
  /** Dollars a month may cost beyond what the plan includes. */
  VIDEO_BUDGET_USD?: string;
  /** The Durable Object that starts the reader's container (worker/reader.ts): only in wrangler.video.jsonc. */
  READER?: DurableObjectNamespace;
  /** Containers that may run at once, and the size of each. */
  VIDEO_READERS?: string;
  READER_VCPU?: string;
  READER_MEM_MIB?: string;
  READER_DISK_MB?: string;
}

export const uploadsOn = (env: Pick<Env, 'ALLOW_UPLOADS'>) => env.ALLOW_UPLOADS === 'on';
export const videosOn = (env: Pick<Env, 'ALLOW_VIDEOS'>) => env.ALLOW_VIDEOS === 'on';
