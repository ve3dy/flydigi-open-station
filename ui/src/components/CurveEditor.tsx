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
const H = 232;
const PAD_L = 42;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 34;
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
  const uid = useId().replace(/:/g, '');
  const gradId = `curve-grad-${uid}`;
  const hatchId = `curve-hatch-${uid}`;
  const shadowId = `curve-node-shadow-${uid}`;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);

  const sorted = [...points].sort((a, b) => a.x - b.x);
  const pathD = sorted
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toSvgX(pt.x).toFixed(1)} ${toSvgY(pt.y).toFixed(1)}`)
    .join(' ');

  const clampNode = (idx: number, pctX: number, pctY: number): CurvePoint => {
    const y = Math.max(0, Math.min(100, Math.round(pctY)));
    if (idx === 0) return { x: 0, y };
    if (idx === points.length - 1) return { x: 100, y };
    const minX = points[idx - 1].x + 2;
    const maxX = points[idx + 1].x - 2;
    return { x: Math.max(minX, Math.min(maxX, Math.round(pctX))), y };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragging === null || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const relY = ((e.clientY - rect.top) / rect.height) * H;
    const pctX = ((relX - PAD_L) / PLOT_W) * 100;
    const pctY = (1 - (relY - PAD_T) / PLOT_H) * 100;

    const next = points.map((p, idx) => (idx === dragging ? clampNode(idx, pctX, pctY) : p));
    onChange(next);
  };

  const handleNodeKeyDown = (idx: number, e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 5 : 1;
    const cur = points[idx];
    if (!cur) return;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowUp') dy = step;
    else if (e.key === 'ArrowDown') dy = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowLeft') dx = -step;
    else return;
    e.preventDefault();
    const next = points.map((p, i) => (i === idx ? clampNode(i, p.x + dx, p.y + dy) : p));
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

  const activeNodeIdx = dragging ?? hovered ?? focused;

  return (
    <div className="curve-editor-wrap">
      <div className="curve-editor-head">
        <span className="curve-editor-title">{title}</span>
        <span className="curve-editor-meta mono num">
          Active {innerDeadzone}%–{outerDeadzone}%
        </span>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="curve-plot-svg"
        style={{ cursor: dragging !== null ? 'grabbing' : 'default' }}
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
            <stop offset="0%" stopColor={accentColor} stopOpacity="0.16" />
            <stop offset="85%" stopColor={accentColor} stopOpacity="0.02" />
            <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
          </linearGradient>
          <pattern id={hatchId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--ink)" strokeOpacity="0.06" strokeWidth="1.5" />
          </pattern>
          <filter id={shadowId} x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow dx="0" dy="1" stdDeviation="1.5" floodColor="#13161c" floodOpacity="0.22" />
          </filter>
        </defs>

        {/* Recessed Plot Field */}
        <rect
          x={PAD_L}
          y={PAD_T}
          width={PLOT_W}
          height={PLOT_H}
          rx={6}
          fill="var(--bg-card)"
          stroke="var(--border-subtle)"
          strokeWidth={1}
        />

        {/* Inner Deadzone & Outer Saturation Hatched Bands */}
        {innerDeadzone > 0 && (
          <g>
            <rect
              x={toSvgX(0)}
              y={PAD_T}
              width={toSvgX(innerDeadzone) - toSvgX(0)}
              height={PLOT_H}
              fill={`url(#${hatchId})`}
            />
            <line
              x1={toSvgX(innerDeadzone)}
              y1={PAD_T}
              x2={toSvgX(innerDeadzone)}
              y2={PAD_T + PLOT_H}
              stroke={accentColor}
              strokeOpacity={0.35}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          </g>
        )}
        {outerDeadzone < 100 && (
          <g>
            <rect
              x={toSvgX(outerDeadzone)}
              y={PAD_T}
              width={toSvgX(100) - toSvgX(outerDeadzone)}
              height={PLOT_H}
              fill={`url(#${hatchId})`}
            />
            <line
              x1={toSvgX(outerDeadzone)}
              y1={PAD_T}
              x2={toSvgX(outerDeadzone)}
              y2={PAD_T + PLOT_H}
              stroke={accentColor}
              strokeOpacity={0.35}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          </g>
        )}

        {/* Architectural Hairline Grid */}
        {[25, 50, 75].map((v) => (
          <g key={v}>
            <line
              x1={toSvgX(v)}
              y1={PAD_T}
              x2={toSvgX(v)}
              y2={PAD_T + PLOT_H}
              stroke="var(--plot-grid)"
              strokeWidth={1}
            />
            <line
              x1={PAD_L}
              y1={toSvgY(v)}
              x2={PAD_L + PLOT_W}
              y2={toSvgY(v)}
              stroke="var(--plot-grid)"
              strokeWidth={1}
            />
          </g>
        ))}

        {/* Clean Single-Origin Axis Ticks */}
        <text
          x={PAD_L - 8}
          y={PAD_T + PLOT_H + 13}
          textAnchor="end"
          fontSize="10"
          fontFamily="var(--font-mono)"
          fill="var(--ink-faint)"
        >
          0
        </text>
        {[25, 50, 75, 100].map((v) => (
          <g key={`tick-${v}`}>
            <text
              x={toSvgX(v)}
              y={PAD_T + PLOT_H + 14}
              textAnchor={v === 100 ? 'end' : 'middle'}
              fontSize="10"
              fontFamily="var(--font-mono)"
              fill="var(--ink-faint)"
            >
              {v}
            </text>
            <text
              x={PAD_L - 8}
              y={toSvgY(v) + 3.5}
              textAnchor="end"
              fontSize="10"
              fontFamily="var(--font-mono)"
              fill="var(--ink-faint)"
            >
              {v}
            </text>
          </g>
        ))}

        {/* Axis Titles */}
        <text
          x={PAD_L + PLOT_W / 2}
          y={H - 4}
          textAnchor="middle"
          fontSize="10"
          fontFamily="var(--font-sans)"
          fill="var(--ink-muted)"
        >
          Input deflection (%)
        </text>
        <text
          x={12}
          y={PAD_T + PLOT_H / 2}
          textAnchor="middle"
          fontSize="10"
          fontFamily="var(--font-sans)"
          fill="var(--ink-muted)"
          transform={`rotate(-90 12 ${PAD_T + PLOT_H / 2})`}
        >
          Output (%)
        </text>

        {/* Linear 1:1 Reference Diagonal */}
        <line
          x1={toSvgX(0)}
          y1={toSvgY(0)}
          x2={toSvgX(100)}
          y2={toSvgY(100)}
          stroke="var(--plot-axis)"
          strokeWidth={1}
          strokeDasharray="3 4"
        />

        {/* Active Curve Area + Precision Stroke */}
        <path
          d={`${pathD} L ${toSvgX(100)} ${toSvgY(0)} L ${toSvgX(0)} ${toSvgY(0)} Z`}
          fill={`url(#${gradId})`}
        />
        <path
          d={pathD}
          fill="none"
          stroke={accentColor}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Real-time Input Marker */}
        {typeof liveInput === 'number' && liveInput > 0.5 && (
          <g pointerEvents="none">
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
              stroke="var(--bg-card)"
              strokeWidth={2}
            />
          </g>
        )}

        {/* Machined Draggable & Keyboard-Accessible Control Nodes */}
        {points.map((pt, idx) => {
          const isDragging = dragging === idx;
          const isActive = activeNodeIdx === idx;
          const showCoords = isActive || (idx > 0 && idx < points.length - 1);
          const cx = toSvgX(pt.x);
          const cy = toSvgY(pt.y);
          const pillW = 48;
          const pillH = 18;
          const pillX = cx > W - 76 ? cx - pillW - 10 : cx + 10;
          const pillY = cy < PAD_T + 28 ? cy + 8 : cy - pillH - 8;

          return (
            <g
              key={idx}
              role="slider"
              tabIndex={0}
              aria-label={`${title} point ${idx + 1}, input ${pt.x}%, output ${pt.y}%`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pt.y}
              onKeyDown={(e) => handleNodeKeyDown(idx, e)}
              onFocus={() => setFocused(idx)}
              onBlur={() => setFocused((prev) => (prev === idx ? null : prev))}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDragging(idx);
              }}
              onPointerEnter={() => setHovered(idx)}
              onPointerLeave={() => setHovered((prev) => (prev === idx ? null : prev))}
              style={{ cursor: isDragging ? 'grabbing' : 'grab', outline: 'none' }}
            >
              <circle cx={cx} cy={cy} r={14} fill="transparent" />
              {isActive && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={isDragging ? 12 : 10}
                  fill={accentColor}
                  fillOpacity={0.14}
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isDragging ? 6.5 : 5.5}
                fill="#ffffff"
                stroke={accentColor}
                strokeWidth={2.5}
                filter={`url(#${shadowId})`}
              />
              {showCoords && (
                <g pointerEvents="none" opacity={isActive ? 1 : 0.78}>
                  <rect
                    x={pillX}
                    y={pillY}
                    width={pillW}
                    height={pillH}
                    rx={9}
                    fill={isActive ? 'var(--cta-bg)' : 'var(--bg-card)'}
                    stroke={isActive ? 'transparent' : 'var(--border-default)'}
                    strokeWidth={1}
                  />
                  <text
                    x={pillX + pillW / 2}
                    y={pillY + 12.2}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight={600}
                    fontFamily="var(--font-mono)"
                    fill={isActive ? 'var(--cta-ink)' : 'var(--ink-secondary)'}
                  >
                    {pt.x},{pt.y}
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
