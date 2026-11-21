import type { Shape } from '../lib/voicings';

interface Props {
  name: string;
  shape: Shape | undefined;
  size?: number;
  lefty?: boolean;
  showFingers?: boolean;
}

/** A standard chord box: strings vertical, nut on top, dots for fingers. */
export default function ChordDiagram({ name, shape, size = 1, lefty = false, showFingers = true }: Props) {
  const strings = shape?.frets.length ?? 6;
  const sx = 13 * size;
  const fy = 16 * size;
  const frets = 5;
  const left = 20 * size;
  const top = 20 * size;
  // Same margin on both sides (the left one holds the fret number), so the grid sits centred under its name.
  const width = left * 2 + sx * (strings - 1);
  const height = top + fy * frets + 8 * size;

  if (!shape) {
    return (
      <svg className="diagram" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${name}: no diagram`}>
        <text x={width / 2} y={height / 2} textAnchor="middle" className="dg-missing">
          ?
        </text>
      </svg>
    );
  }

  const fretted = shape.frets.filter((f) => f > 0);
  const max = fretted.length ? Math.max(...fretted) : 0;
  const min = fretted.length ? Math.min(...fretted) : 0;
  const base = max <= frets ? 1 : min;
  const xOf = (i: number) => left + sx * (lefty ? strings - 1 - i : i);
  const yOf = (f: number) => top + fy * (f - base + 0.5);

  return (
    <svg className="diagram" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${name} chord: ${shape.frets.map((f) => (f < 0 ? 'x' : f)).join(' ')}`}>
      {base === 1 ? (
        <rect x={left - 1} y={top - 3 * size} width={sx * (strings - 1) + 2} height={3.5 * size} rx={1} className="dg-nut" />
      ) : (
        <text x={left - 7 * size} y={top + fy * 0.5 + 4 * size} textAnchor="end" className="dg-base" fontSize={10 * size}>
          {base}
        </text>
      )}
      {Array.from({ length: frets + 1 }, (_, i) => (
        <line key={'f' + i} x1={left} x2={left + sx * (strings - 1)} y1={top + fy * i} y2={top + fy * i} className="dg-fret" />
      ))}
      {Array.from({ length: strings }, (_, i) => (
        <line key={'s' + i} x1={left + sx * i} x2={left + sx * i} y1={top} y2={top + fy * frets} className="dg-string" strokeWidth={1 + (lefty ? i : strings - 1 - i) * 0.12} />
      ))}
      {shape.frets.map((f, i) =>
        f <= 0 ? (
          <text key={'o' + i} x={xOf(i)} y={top - 7 * size} textAnchor="middle" className={f < 0 ? 'dg-x' : 'dg-o'} fontSize={10 * size}>
            {f < 0 ? '×' : '○'}
          </text>
        ) : null,
      )}
      {shape.barre && (
        // The barre only just covers its outer strings, so it never spills past the grid.
        <rect
          x={Math.min(xOf(shape.barre.from), xOf(shape.barre.to)) - 3 * size}
          y={yOf(shape.barre.fret) - 4.5 * size}
          width={Math.abs(xOf(shape.barre.to) - xOf(shape.barre.from)) + 6 * size}
          height={9 * size}
          rx={4.5 * size}
          className="dg-dot"
        />
      )}
      {shape.frets.map((f, i) => {
        if (f <= 0) return null;
        const onBarre = shape.barre && f === shape.barre.fret && i >= shape.barre.from && i <= shape.barre.to;
        const finger = shape.fingers[i];
        return (
          <g key={'d' + i}>
            {!onBarre && <circle cx={xOf(i)} cy={yOf(f)} r={5.5 * size} className="dg-dot" />}
            {showFingers && finger > 0 && (!onBarre || i === shape.barre!.from) && (
              <text x={xOf(i)} y={yOf(f) + 3.4 * size} textAnchor="middle" className="dg-finger" fontSize={8.5 * size}>
                {finger}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
