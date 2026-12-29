/**
 * For every test (vite.config.ts, setupFiles): nothing asks an outside site. A test that needs an answer
 * from one stubs `fetch` with made-up ones; one that forgets fails here instead of asking.
 */
const real = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (['localhost', '127.0.0.1'].includes(url.hostname) || !/^https?:$/.test(url.protocol)) return real(input, init);
  return Promise.reject(new Error(`a test asked ${url.hostname}: stub fetch`));
}) as typeof fetch;
