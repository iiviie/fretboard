/// <reference types="@cloudflare/workers-types" />
/**
 * The Worker's typecheck also reads browser files it imports through shared code
 * (server/songs/validate.ts → src/lib/api.ts). The browser's lib types `res.json()` as any while
 * Cloudflare's types say unknown; this gives those files the browser's answer back.
 */
interface Body {
  json(): Promise<any>;
}
