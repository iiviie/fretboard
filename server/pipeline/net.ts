/**
 * Songsterr and Ultimate Guitar answer 429 (too many requests) when a build fetches many parts or
 * versions in a row: wait and try again, a few times, instead of failing the stage.
 */
import { getTab as ugGetTab, songsterr as ssPart } from '../ug';

export async function retry<T>(fn: () => Promise<T>, tries = 5, firstWaitMs = 2000): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      const m = (e as Error).message;
      if (i + 1 >= tries || !/\b(429|502|503|504)\b/.test(m)) throw e;
      await new Promise((r) => setTimeout(r, firstWaitMs * 2 ** i));
    }
  }
}

export const songsterr = (id: number, part?: number) => retry(() => ssPart(id, part));
export const getTab = (url: string) => retry(() => ugGetTab(url));
