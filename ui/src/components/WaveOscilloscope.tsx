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
  height = 68,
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

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fbfdff';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(29, 78, 216, 0.08)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= w; gx += 40) {
      ctx.beginPath();
      ctx.moveTo(gx + 0.5, 0);
      ctx.lineTo(gx + 0.5, h);
      ctx.stroke();
    }
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(0, h / 2 + 0.5);
    ctx.lineTo(w, h / 2 + 0.5);
    ctx.stroke();

    if (samples.length < 2) return;

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.75;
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
    <div style={{ border: '1px solid var(--rule)', borderRadius: 2, overflow: 'hidden', background: '#fff' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          padding: '4px 8px',
          borderBottom: '1px solid var(--rule-subtle)',
          background: 'var(--surface-subtle)',
        }}
      >
        <span className="mono" style={{ fontSize: 10.5, fontWeight: 600, color: 'var(--ink)' }}>
          {label}
        </span>
        <span className="mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
          PK {(peak * 100).toFixed(0)}%{unit ? ` ${unit}` : ''}
        </span>
      </div>
      <canvas ref={canvasRef} width={440} height={height} style={{ width: '100%', height, display: 'block' }} />
    </div>
  );
};
