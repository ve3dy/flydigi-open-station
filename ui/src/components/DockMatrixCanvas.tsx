import React, { useId } from 'react';
import type { DockLedCoord } from '../types/api';

interface DockMatrixCanvasProps {
  coords: DockLedCoord[];
  colors: [number, number, number][];
  onPaintLed?: (index: number) => void;
  compact?: boolean;
}

const CD2_ROW_COUNTS = [14, 15, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];

export const DockMatrixCanvas: React.FC<DockMatrixCanvasProps> = ({
  coords,
  colors,
  onPaintLed,
  compact = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const [painting, setPainting] = React.useState(false);

  const ledCoords: DockLedCoord[] = React.useMemo(() => {
    if (coords.length > 0) return coords;
    const out: DockLedCoord[] = [];
    let idx = 0;
    const maxCols = 16;
    for (let row = 0; row < CD2_ROW_COUNTS.length && idx < 162; row++) {
      const cols = CD2_ROW_COUNTS[row];
      const y = row / (CD2_ROW_COUNTS.length - 1);
      const offset = (maxCols - cols) / 2;
      for (let col = 0; col < cols && idx < 162; col++) {
        const x = (offset + col) / (maxCols - 1);
        out.push({ index: idx, row, col, x, y });
        idx++;
      }
    }
    return out;
  }, [coords]);

  return (
    <svg
      viewBox="0 0 360 344"
      style={{
        width: '100%',
        maxWidth: compact ? 300 : 420,
        height: 'auto',
        display: 'block',
        background: 'var(--plot-bg)',
        border: '1px solid var(--rule)',
        borderRadius: 'var(--radius-md)',
        touchAction: 'none',
        margin: '0 auto',
      }}
      onPointerUp={() => setPainting(false)}
      onPointerLeave={() => setPainting(false)}
      role="img"
      aria-label="Flydigi CD2 162-LED triangular matrix"
    >
      <defs>
        <linearGradient id={`dock-shell-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1b1e26" />
          <stop offset="100%" stopColor="#0f1116" />
        </linearGradient>
      </defs>

      {!compact && (
        <>
          <text
            x={16}
            y={22}
            fontSize="11"
            fontWeight={500}
            fontFamily="Plus Jakarta Sans, sans-serif"
            fill="var(--plot-label)"
          >
            CD2 162-LED matrix
          </text>
          <text
            x={344}
            y={22}
            textAnchor="end"
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
            fill="var(--ink-muted)"
          >
            16 rows
          </text>
          <line x1={14} y1={31} x2={346} y2={31} stroke="var(--plot-grid)" strokeWidth={1} />
        </>
      )}

      {/* Sculpted Anodized Outer Bezel */}
      <polygon
        points="32,40 328,40 352,86 212,334 148,334 8,86"
        fill={`url(#dock-shell-${uid})`}
        stroke="rgba(255,255,255,0.14)"
        strokeWidth={1.5}
      />

      {/* Frosted Diffuser Inner Chamber */}
      <polygon
        points="39,46 321,46 342,86 207,327 153,327 18,86"
        fill="#0b0d12"
        stroke="rgba(255,255,255,0.06)"
        strokeWidth={1}
      />

      {ledCoords.map((pt) => {
        const rgb = colors[pt.index] ?? [245, 176, 39];
        const lum = rgb[0] + rgb[1] + rgb[2];
        const isLit = lum > 28;
        const fill = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
        return (
          <circle
            key={pt.index}
            cx={22 + pt.x * 316}
            cy={53 + pt.y * 268}
            r={5.1}
            fill={fill}
            stroke={isLit ? 'rgba(255,255,255,0.32)' : 'rgba(255,255,255,0.10)'}
            strokeWidth={0.8}
            style={{ cursor: onPaintLed ? 'crosshair' : 'default' }}
            onPointerDown={() => {
              setPainting(true);
              onPaintLed?.(pt.index);
            }}
            onPointerEnter={() => {
              if (painting) onPaintLed?.(pt.index);
            }}
          >
            <title>
              LED #{pt.index} (R{pt.row}:C{pt.col}) rgb({rgb[0]},{rgb[1]},{rgb[2]})
            </title>
          </circle>
        );
      })}
    </svg>
  );
};
