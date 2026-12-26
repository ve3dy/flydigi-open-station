import React, { useId, useRef, useState } from 'react';
import type { CurvePoint } from '../types/api';

interface CurveEditorProps {
  title: string;
  points: CurvePoint[];
  innerDeadzone: number;
  outerDeadzone: number;
  liveInput?: number;
  accentColor?: string;
  onChange: (points: CurvePoint[]) => void;
}

const W = 460;
const H = 228;
const PAD_L = 48;
const PAD_R = 20;
const PAD_T = 16;
const PAD_B = 38;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;

function toSvgX(pct: number): number {
  return PAD_L + (pct / 100) * PLOT_W;
}
function toSvgY(pct: number): number {
  return PAD_T + ((100 - pct) / 100) * PLOT_H;
}

export const CurveEditor: React.FC<CurveEditorProps> = ({
  title,
  points,
  innerDeadzone,
  outerDeadzone,
  liveInput,
  accentColor = 'var(--accent)',
  onChange,
}) => {
  const gradId = useId();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);

  const sorted = [...points].sort((a, b) => a.x - b.x);
  const pathD = sorted
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toSvgX(pt.x).toFixed(1)} ${toSvgY(pt.y).toFixed(1)}`)
    .join(' ');

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragging === null || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const relY = ((e.clientY - rect.top) / rect.height) * H;
    const pctX = Math.max(0, Math.min(100, Math.round(((relX - PAD_L) / PLOT_W) * 100)));
    const pctY = Math.max(0, Math.min(100, Math.round((1 - (relY - PAD_T) / PLOT_H) * 100)));

    const next = points.map((p, idx) => {
      if (idx !== dragging) return p;
      if (idx === 0) return { x: 0, y: pctY };
      if (idx === points.length - 1) return { x: 100, y: pctY };
      const minX = points[idx - 1].x + 2;
      const maxX = points[idx + 1].x - 2;
      return { x: Math.max(minX, Math.min(maxX, pctX)), y: pctY };
    });
    onChange(next);
  };

  const evaluateY = (x: number): number => {
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (x >= a.x && x <= b.x) {
        const span = Math.max(1, b.x - a.x);
        const t = (x - a.x) / span;
        return a.y + t * (b.y - a.y);
      }
    }
    return x;
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-secondary)' }}>
          {title}
        </span>
        <span className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
          Deadzone {innerDeadzone}% – {outerDeadzone}%
        </span>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="blueprint-plot"
        style={{
          width: '100%',
          height: 'auto',
          display: 'block',
          touchAction: 'none',
          cursor: dragging !== null ? 'grabbing' : 'crosshair',
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDragging(null)}
        onPointerLeave={() => {
          setDragging(null);
          setHovered(null);
        }}
        role="img"
        aria-label={`${title} response curve`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accentColor} stopOpacity="0.20" />
            <stop offset="100%" stopColor={accentColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Deadzone & Saturation Bands */}
        {innerDeadzone > 0 && (
          <rect
            x={toSvgX(0)}
            y={PAD_T}
            width={toSvgX(innerDeadzone) - toSvgX(0)}
            height={PLOT_H}
            fill="var(--vermilion)"
            fillOpacity={0.12}
          />
        )}
        {outerDeadzone < 100 && (
          <rect
            x={toSvgX(outerDeadzone)}
            y={PAD_T}
            width={toSvgX(100) - toSvgX(outerDeadzone)}
            height={PLOT_H}
            fill="var(--vermilion)"
            fillOpacity={0.10}
          />
        )}

        {/* Quiet Hairline Grid */}
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line
              x1={toSvgX(v)}
              y1={PAD_T}
              x2={toSvgX(v)}
              y2={PAD_T + PLOT_H}
              stroke={v === 0 || v === 100 ? 'var(--plot-axis)' : 'var(--plot-grid)'}
              strokeWidth={1}
            />
            <line
              x1={PAD_L}
              y1={toSvgY(v)}
              x2={PAD_L + PLOT_W}
              y2={toSvgY(v)}
              stroke={v === 0 || v === 100 ? 'var(--plot-axis)' : 'var(--plot-grid)'}
              strokeWidth={1}
            />
            <text
              x={toSvgX(v)}
              y={PAD_T + PLOT_H + 15}
              textAnchor="middle"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
              fill="var(--plot-label)"
            >
              {v}
            </text>
            <text
              x={PAD_L - 10}
              y={toSvgY(v) + 3.5}
              textAnchor="end"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
              fill="var(--plot-label)"
            >
              {v}
            </text>
          </g>
        ))}

        {/* Sentence-case Axis Labels */}
        <text
          x={PAD_L + PLOT_W / 2}
          y={H - 5}
          textAnchor="middle"
          fontSize="10"
          fontFamily="Plus Jakarta Sans, sans-serif"
          fill="var(--plot-label)"
        >
          Input deflection (%)
        </text>
        <text
          x={13}
          y={PAD_T + PLOT_H / 2}
          textAnchor="middle"
          fontSize="10"
          fontFamily="Plus Jakarta Sans, sans-serif"
          fill="var(--plot-label)"
          transform={`rotate(-90 13 ${PAD_T + PLOT_H / 2})`}
        >
          Output (%)
        </text>

        {/* Linear 1:1 Reference Line */}
        <line
          x1={toSvgX(0)}
          y1={toSvgY(0)}
          x2={toSvgX(100)}
          y2={toSvgY(100)}
          stroke="var(--plot-axis)"
          strokeWidth={1}
          strokeDasharray="4 4"
        />

        {/* Response Curve Fill & Stroke */}
        <path d={`${pathD} L ${toSvgX(100)} ${toSvgY(0)} L ${toSvgX(0)} ${toSvgY(0)} Z`} fill={`url(#${gradId})`} />
        <path d={pathD} fill="none" stroke={accentColor} strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" />

        {/* Real-time Input Marker */}
        {typeof liveInput === 'number' && liveInput > 0.5 && (
          <g>
            <line
              x1={toSvgX(liveInput)}
              y1={PAD_T}
              x2={toSvgX(liveInput)}
              y2={PAD_T + PLOT_H}
              stroke="var(--ok)"
              strokeWidth={1}
              strokeDasharray="3 2"
            />
            <circle
              cx={toSvgX(liveInput)}
              cy={toSvgY(evaluateY(liveInput))}
              r={4.5}
              fill="var(--ok)"
              stroke="var(--surface)"
              strokeWidth={2}
            />
          </g>
        )}

        {/* Draggable Control Nodes */}
        {points.map((pt, idx) => {
          const isDragging = dragging === idx;
          const showCoords = isDragging || hovered === idx || (idx > 0 && idx < points.length - 1);
          const cx = toSvgX(pt.x);
          const cy = toSvgY(pt.y);
          const pillX = cx > W - 80 ? cx - 60 : cx + 8;
          const pillY = cy > H - 64 ? cy - 22 : cy + 6;
          return (
            <g
              key={idx}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragging(idx);
              }}
              onPointerEnter={() => setHovered(idx)}
              onPointerLeave={() => setHovered((prev) => (prev === idx ? null : prev))}
              style={{ cursor: 'grab' }}
            >
              <circle cx={cx} cy={cy} r={12} fill="transparent" />
              {isDragging && (
                <circle cx={cx} cy={cy} r={11} fill={accentColor} fillOpacity={0.2} />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isDragging ? 6.5 : 5}
                fill="var(--surface)"
                stroke={isDragging ? 'var(--vermilion)' : accentColor}
                strokeWidth={2.25}
              />
              {showCoords && (
                <g pointerEvents="none" opacity={isDragging || hovered === idx ? 1 : 0.72}>
                  <rect
                    x={pillX}
                    y={pillY}
                    width={52}
                    height={18}
                    rx={4}
                    fill="var(--surface-elev)"
                    stroke="var(--rule)"
                    strokeWidth={1}
                  />
                  <text
                    x={pillX + 26}
                    y={pillY + 12}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight={500}
                    fontFamily="JetBrains Mono, monospace"
                    fill="var(--ink)"
                  >
                    {pt.x}, {pt.y}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};
