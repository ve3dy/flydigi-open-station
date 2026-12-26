import React, { useRef, useState } from 'react';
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
const H = 226;
const PAD_L = 50;
const PAD_R = 18;
const PAD_T = 14;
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
  accentColor = '#1d4ed8',
  onChange,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);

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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="mono" style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--ink-muted)' }}>
          {title}
        </span>
        <span className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
          DZ {innerDeadzone}%..{outerDeadzone}%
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
        onPointerLeave={() => setDragging(null)}
        role="img"
        aria-label={`${title} response curve`}
      >
        {innerDeadzone > 0 && (
          <rect
            x={toSvgX(0)}
            y={PAD_T}
            width={toSvgX(innerDeadzone) - toSvgX(0)}
            height={PLOT_H}
            fill="rgba(200, 75, 31, 0.10)"
          />
        )}
        {outerDeadzone < 100 && (
          <rect
            x={toSvgX(outerDeadzone)}
            y={PAD_T}
            width={toSvgX(100) - toSvgX(outerDeadzone)}
            height={PLOT_H}
            fill="rgba(200, 75, 31, 0.08)"
          />
        )}

        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line
              x1={toSvgX(v)}
              y1={PAD_T}
              x2={toSvgX(v)}
              y2={PAD_T + PLOT_H}
              stroke="#cbd5e1"
              strokeWidth={v === 0 || v === 100 ? 1 : 0.75}
            />
            <line
              x1={PAD_L}
              y1={toSvgY(v)}
              x2={PAD_L + PLOT_W}
              y2={toSvgY(v)}
              stroke="#cbd5e1"
              strokeWidth={v === 0 || v === 100 ? 1 : 0.75}
            />
            <text x={toSvgX(v)} y={PAD_T + PLOT_H + 16} textAnchor="middle" fontSize="10" fontFamily="JetBrains Mono, monospace" fill="#4e6278">
              {v}
            </text>
            <text x={PAD_L - 10} y={toSvgY(v) + 3.5} textAnchor="end" fontSize="10" fontFamily="JetBrains Mono, monospace" fill="#4e6278">
              {v}
            </text>
          </g>
        ))}

        <text
          x={PAD_L + PLOT_W / 2}
          y={H - 5}
          textAnchor="middle"
          fontSize="9"
          fontWeight={600}
          fontFamily="JetBrains Mono, monospace"
          fill="#4e6278"
        >
          INPUT DEFLECTION (%)
        </text>
        <text
          x={12}
          y={PAD_T + PLOT_H / 2}
          textAnchor="middle"
          fontSize="9"
          fontWeight={600}
          fontFamily="JetBrains Mono, monospace"
          fill="#4e6278"
          transform={`rotate(-90 12 ${PAD_T + PLOT_H / 2})`}
        >
          OUTPUT (%)
        </text>

        <line x1={toSvgX(0)} y1={toSvgY(0)} x2={toSvgX(100)} y2={toSvgY(100)} stroke="#94a3b8" strokeWidth={1} strokeDasharray="3 3" />
        <path d={`${pathD} L ${toSvgX(100)} ${toSvgY(0)} L ${toSvgX(0)} ${toSvgY(0)} Z`} fill={accentColor} fillOpacity={0.09} />
        <path d={pathD} fill="none" stroke={accentColor} strokeWidth={2.2} />

        {typeof liveInput === 'number' && liveInput > 0.5 && (
          <g>
            <line
              x1={toSvgX(liveInput)}
              y1={PAD_T}
              x2={toSvgX(liveInput)}
              y2={PAD_T + PLOT_H}
              stroke="#047857"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
            <circle cx={toSvgX(liveInput)} cy={toSvgY(evaluateY(liveInput))} r={4} fill="#047857" stroke="#ffffff" strokeWidth={1.5} />
          </g>
        )}

        {points.map((pt, idx) => (
          <g
            key={idx}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(idx);
            }}
            style={{ cursor: 'grab' }}
          >
            <circle
              cx={toSvgX(pt.x)}
              cy={toSvgY(pt.y)}
              r={dragging === idx ? 6.5 : 5}
              fill="#ffffff"
              stroke={dragging === idx ? '#b23b12' : accentColor}
              strokeWidth={2}
            />
            {idx > 0 && idx < points.length - 1 && (
              <text
                x={toSvgX(pt.x) + 12}
                y={toSvgY(pt.y) + 14}
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
                fill="#101d2e"
                style={{ paintOrder: 'stroke', stroke: '#fbfdff', strokeWidth: 3.5 }}
              >
                ({pt.x}, {pt.y})
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
};
