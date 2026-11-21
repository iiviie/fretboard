import type { SVGProps } from 'react';

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 18, children, ...rest }: P & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const Search = (p: P) => (<Svg {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Svg>);
export const Play = (p: P) => (<Svg {...p}><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none" /></Svg>);
export const Pause = (p: P) => (<Svg {...p}><rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /></Svg>);
export const Restart = (p: P) => (<Svg {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></Svg>);
export const Minus = (p: P) => (<Svg {...p}><path d="M5 12h14" /></Svg>);
export const Plus = (p: P) => (<Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>);
export const Sun = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></Svg>);
export const Moon = (p: P) => (<Svg {...p}><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></Svg>);
export const Star = ({ filled, ...p }: P & { filled?: boolean }) => (<Svg {...p}><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3l-5.5 2.9 1-6.2L3 9.6l6.2-.9z" fill={filled ? 'currentColor' : 'none'} /></Svg>);
export const Scroll = (p: P) => (<Svg {...p}><path d="M12 4v16M6 14l6 6 6-6" /></Svg>);
export const Video = (p: P) => (<Svg {...p}><rect x="2.5" y="5" width="14" height="14" rx="2.5" /><path d="m16.5 10 5-3v10l-5-3" /></Svg>);
export const Drum = (p: P) => (<Svg {...p}><ellipse cx="12" cy="8" rx="8" ry="3" /><path d="M4 8v8c0 1.7 3.6 3 8 3s8-1.3 8-3V8" /><path d="m15 3 4-1.5M9 3 5 1.5" /></Svg>);
export const Metronome = (p: P) => (<Svg {...p}><path d="M8 3h8l4 18H4z" /><path d="m12 16 5-9" /></Svg>);
export const Guitar = (p: P) => (<Svg {...p}><path d="m19.5 4.5-6.8 6.8" /><path d="m17 2 5 5" /><circle cx="9" cy="15" r="1.2" /><path d="M11.3 10.7c-1.6-1-3.9-.6-5 .9L4.3 14c-1.8 2.3-1.3 5.4 1 6.9 2.1 1.4 5 .9 6.6-1.1l2.3-2.8c1.2-1.5 1-3.6-.3-5" /></Svg>);
export const Close = (p: P) => (<Svg {...p}><path d="M6 6l12 12M18 6 6 18" /></Svg>);
export const Back = (p: P) => (<Svg {...p}><path d="M15 18l-6-6 6-6" /></Svg>);
export const External = (p: P) => (<Svg {...p}><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></Svg>);
export const Repeat = (p: P) => (<Svg {...p}><path d="M17 2l4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" /></Svg>);
export const Sliders = (p: P) => (<Svg {...p}><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></Svg>);
export const Link = (p: P) => (<Svg {...p}><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></Svg>);
export const Sparkle = (p: P) => (<Svg {...p}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" /></Svg>);
