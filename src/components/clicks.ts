import { useRef } from 'react';

/**
 * A click, not the end of a drag that selected text: the pointer barely moved since it went down,
 * and nothing is selected.
 */
export function useClickNotDrag() {
  const down = useRef<{ x: number; y: number } | null>(null);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      down.current = { x: e.clientX, y: e.clientY };
    },
    isClick: (e: React.MouseEvent) => {
      const d = down.current;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return false;
      const sel = window.getSelection();
      return !sel || sel.isCollapsed || !sel.toString().trim();
    },
  };
}
