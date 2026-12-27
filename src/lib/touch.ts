/** A screen worked with a finger: no pointer to hover with, no keys to press (src/styles.css asks the same). */
export const onTouch = (): boolean => typeof matchMedia === 'function' && matchMedia('(hover: none), (pointer: coarse)').matches;
