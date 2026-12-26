import React from 'react';
import type { DockLedCoord } from '../types/api';

interface DockMatrixCanvasProps {
  coords: DockLedCoord[];
  colors: [number, number, number][];
  onPaintLed?: (index: number) => void;
}

const CD2_ROW_COUNTS = [14, 15, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];

export const DockMatrixCanvas: React.FC<DockMatrixCanvasProps> = ({ coords, colors, onPaintLed }) => {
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
        maxWidth: 420,
        height: 'auto',
        display: 'block',
        background: '#122134',
        border: '1px solid #253d5c',
        borderRadius: 3,
        touchAction: 'none',
        margin: '0 auto',
      }}
      onPointerUp={() => setPainting(false)}
      onPointerLeave={() => setPainting(false)}
      role="img"
      aria-label="Flydigi CD2 162-LED triangular matrix editor"
    >
      <text x={12} y={20} fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#b6c8dc">
        CD2 · 162-LED MATRIX
      </text>
      <text x={348} y={20} textAnchor="end" fontSize="9.5" fontFamily="JetBrains Mono, monospace" fill="#60a5fa">
        0x61 / 0x62
      </text>
      <line x1={12} y1={28} x2={348} y2={28} stroke="#223b59" strokeWidth={1} />

      <polygon
        points="34,38 326,38 350,84 210,334 150,334 10,84"
        fill="#0c1726"
        stroke="#325178"
        strokeWidth={1.5}
      />

      {ledCoords.map((pt) => {
        const rgb = colors[pt.index] ?? [29, 78, 216];
        const fill = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
        return (
          <circle
            key={pt.index}
            cx={22 + pt.x * 316}
            cy={49 + pt.y * 273}
            r={5.1}
            fill={fill}
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={0.75}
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
