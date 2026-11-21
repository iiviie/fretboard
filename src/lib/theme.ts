/** Dark / light, shared by the top bar and the setup panel. */
import { useEffect, useState } from 'react';
import { load, save } from './storage';

export type Theme = 'dark' | 'light';
const listeners = new Set<(t: Theme) => void>();
let current: Theme = load<Theme>('theme', 'dark');
document.documentElement.dataset.theme = current;

export function setTheme(t: Theme) {
  current = t;
  document.documentElement.dataset.theme = t;
  save('theme', t);
  listeners.forEach((l) => l(t));
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const [t, set] = useState(current);
  useEffect(() => {
    listeners.add(set);
    return () => void listeners.delete(set);
  }, []);
  return [t, setTheme];
}
