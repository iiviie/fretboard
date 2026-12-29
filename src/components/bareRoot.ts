/**
 * For tests only: runs a component with its effects, by the real React, where there is no browser. It must draw nothing
 * itself (what it shows is caught by the test); `window` and `localStorage` are stand-ins, there from the import on.
 */
import type { ReactNode } from 'react';

const kept = new Map<string, string>();
const box = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
Object.assign(globalThis, { window: globalThis, HTMLIFrameElement: class {}, localStorage: box, IS_REACT_ACT_ENVIRONMENT: true });

/** `show` draws it (again), `press` does something a visitor would, `wait` lets time go by (vi.useFakeTimers) with all that comes of it, `close` takes it away. */
export async function bareRoot() {
  const [{ act }, { createRoot }] = await Promise.all([import('react'), import('react-dom/client')]);
  const { vi } = await import('vitest');
  const root = createRoot({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', ownerDocument: null, textContent: '', addEventListener() {} } as unknown as Element);
  return {
    show: (what: ReactNode) => act(async () => void root.render(what)),
    press: (what: () => void) => act(async () => what()),
    wait: (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms))),
    close: () => act(async () => root.unmount()),
  };
}
