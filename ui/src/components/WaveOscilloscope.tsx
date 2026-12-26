import React, { useEffect, useRef } from 'react';

interface WaveOscilloscopeProps {
  label: string;
  samples: number[];
  color: string;
  height?: number;
  unit?: string;
}

export const WaveOscilloscope: React.FC<WaveOscilloscopeProps> = ({
  label,
  samples,
  color,
  height = 72,
  unit = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;

    const styles = getComputedStyle(document.documentElement);
    const bg = styles.getPropertyValue('--plot-bg').trim() || '#0f131a';
    const grid = styles.getPropertyValue('--plot-grid').trim() || 'rgba(255,255,255,0.075)';
    const axis = styles.getPropertyValue('--plot-axis').trim() || 'rgba(255,255,255,0.16)';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= w; gx += 44) {
      ctx.beginPath();
      ctx.moveTo(gx + 0.5, 0);
      ctx.lineTo(gx + 0.5, h);
      ctx.stroke();
    }

    ctx.strokeStyle = axis;
    ctx.beginPath();
    ctx.moveTo(0, h / 2 + 0.5);
    ctx.lineTo(w, h / 2 + 0.5);
    ctx.stroke();

    if (samples.length < 2) return;

    const varMatch = /^var\(\s*(--[^,\s)]+)\s*(?:,\s*([^)]+))?\)$/.exec(color.trim());
    const resolvedColor = varMatch
      ? styles.getPropertyValue(varMatch[1]).trim() || varMatch[2]?.trim() || '#0b5fd7'
      : color;

    ctx.strokeStyle = resolvedColor;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const step = w / (samples.length - 1);
    for (let i = 0; i < samples.length; i++) {
      const v = Math.max(-1, Math.min(1, samples[i]));
      const x = i * step;
      const y = h / 2 - v * (h * 0.42);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [samples, color]);

  const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

  return (
    <div
      style={{
        border: '1px solid var(--rule)',
        borderRadius: 'var(--radius-md)',
        overflow: 'hidden',
        background: 'var(--plot-bg)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '6px 11px',
          borderBottom: '1px solid var(--rule-subtle)',
          background: 'var(--surface-subtle)',
        }}
      >
        <span className="mono" style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink)' }}>
          {label}
        </span>
        <span className="mono num" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
          PK {(peak * 100).toFixed(0)}%{unit ? ` ${unit}` : ''}
        </span>
      </div>
      <canvas ref={canvasRef} width={440} height={height} style={{ width: '100%', height, display: 'block' }} />
    </div>
  );
};
