import React, { useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowsLeftRight,
  CaretDown,
  CaretRight,
  Check,
} from '@phosphor-icons/react';
import { CurveEditor } from '../components/CurveEditor';
import {
  AxisInvertGlyph,
  CurvePresetGlyph,
  GateShapeGlyph,
  StickDomeGlyph,
} from '../components/FeatureGlyphs';
import { STICK_CURVE_PRESETS } from '../data/hardware';
import type { CurvePoint, MappingConfig, StickConfig } from '../types/api';

export interface SticksViewProps {
  mapping: MappingConfig;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  proMode: boolean;
}

const PRESETS: { id: StickConfig['preset']; label: string }[] = [
  { id: 'default', label: 'Default' },
  { id: 'fast', label: 'Fast' },
  { id: 'precise', label: 'Precise' },
  { id: 'delayed', label: 'Delayed' },
  { id: 'custom', label: 'Custom' },
];

const DIRECTIONAL_MODES: { id: StickConfig['directionalMode']; label: string }[] = [
  { id: 'analog', label: 'Analog' },
  { id: '4way', label: '4-Way' },
  { id: '8way', label: '8-Way' },
  { id: 'mouse', label: 'Mouse' },
];

function clonePoints(pts: CurvePoint[]): CurvePoint[] {
  return pts.map((p) => ({ x: p.x, y: p.y }));
}

const StickGateMini: React.FC<{ stick: StickConfig; accentColor: string }> = ({
  stick,
  accentColor,
}) => {
  const size = 96;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 38;
  const innerR = (stick.innerDeadzone / 100) * maxR;
  const outerR = (stick.outerDeadzone / 100) * maxR;
  const ringR = (stick.outerRingThreshold / 100) * maxR;
  const isSquare = stick.boundaryMode === 'square';

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{
        background: 'var(--plot-bg)',
        border: '1px solid var(--border-subtle)',
        borderRadius: 'var(--radius-md)',
        flexShrink: 0,
      }}
      role="img"
      aria-label={`Stick ${stick.boundaryMode} gate and deadzone preview`}
    >
      <line x1={cx} y1={8} x2={cx} y2={size - 8} stroke="var(--plot-grid)" strokeWidth={1} />
      <line x1={8} y1={cy} x2={size - 8} y2={cy} stroke="var(--plot-grid)" strokeWidth={1} />

      {isSquare ? (
        <rect
          x={cx - maxR}
          y={cy - maxR}
          width={maxR * 2}
          height={maxR * 2}
          rx={4}
          fill="none"
          stroke="var(--plot-axis)"
          strokeWidth={1.2}
        />
      ) : (
        <circle cx={cx} cy={cy} r={maxR} fill="none" stroke="var(--plot-axis)" strokeWidth={1.2} />
      )}

      {isSquare ? (
        <rect
          x={cx - outerR}
          y={cy - outerR}
          width={outerR * 2}
          height={outerR * 2}
          rx={3}
          fill={accentColor}
          fillOpacity={0.12}
          stroke={accentColor}
          strokeWidth={1.35}
        />
      ) : (
        <circle
          cx={cx}
          cy={cy}
          r={outerR}
          fill={accentColor}
          fillOpacity={0.12}
          stroke={accentColor}
          strokeWidth={1.35}
        />
      )}

      {stick.outerRingKey && (
        <circle
          cx={cx}
          cy={cy}
          r={ringR}
          fill="none"
          stroke="var(--ink-muted)"
          strokeWidth={1}
          strokeDasharray="3 2"
        />
      )}

      <circle
        cx={cx}
        cy={cy}
        r={Math.max(2, innerR)}
        fill="var(--vermilion)"
        fillOpacity={0.28}
        stroke="var(--vermilion)"
        strokeWidth={1}
      />

      <circle cx={cx} cy={cy} r={2} fill="var(--ink)" />
    </svg>
  );
};

interface StickPanelProps {
  title: string;
  subtitle: string;
  accentColor: string;
  stick: StickConfig;
  proMode: boolean;
  onChange: (next: StickConfig) => void;
}

const StickPanel: React.FC<StickPanelProps> = ({
  title,
  subtitle,
  accentColor,
  stick,
  proMode,
  onChange,
}) => {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const showAdvanced = proMode || advancedOpen;

  const setPreset = (preset: StickConfig['preset']) => {
    onChange({
      ...stick,
      preset,
      points: clonePoints(STICK_CURVE_PRESETS[preset]),
    });
  };

  return (
    <section className="studio-section">
      <div className="studio-section-head">
        <div>
          <h2 className="studio-section-title" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <span style={{ color: accentColor, display: 'inline-flex' }}>
              <StickDomeGlyph side={title.startsWith('Left') ? 'L' : 'R'} size={20} />
            </span>
            {title}
          </h2>
          <p className="studio-section-sub">{subtitle}</p>
        </div>
        <span className="chip" style={{ textTransform: 'capitalize' }}>
          {stick.preset} · {stick.boundaryMode}
        </span>
      </div>

      <div className="studio-surface">
        <div className="seg" style={{ width: '100%' }} role="group" aria-label={`${title} curve preset`}>
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`seg-btn ${stick.preset === p.id ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => setPreset(p.id)}
            >
              <CurvePresetGlyph preset={p.id} size={13} />
              <span>{p.label}</span>
            </button>
          ))}
        </div>

        <CurveEditor
          title={`${title} response curve`}
          points={stick.points}
          innerDeadzone={stick.innerDeadzone}
          outerDeadzone={stick.outerDeadzone}
          accentColor={accentColor}
          onChange={(points) => onChange({ ...stick, preset: 'custom', points })}
        />

        {/* Gate Preview + Deadzone & Saturation Sliders */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 20,
            paddingTop: 4,
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <StickGateMini stick={stick} accentColor={accentColor} />
          <div className="setting-list" style={{ flex: 1, minWidth: 0 }}>
            <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8, padding: '12px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="setting-label">Inner deadzone</span>
                <span className="mono num" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                  {stick.innerDeadzone}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={40}
                value={stick.innerDeadzone}
                className={accentColor === 'var(--secondary)' ? 'slider-secondary' : undefined}
                style={{ '--range-pct': `${(stick.innerDeadzone / 40) * 100}%` } as React.CSSProperties}
                aria-label={`${title} inner deadzone`}
                onChange={(e) => onChange({ ...stick, innerDeadzone: Number(e.target.value) })}
              />
            </div>

            <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8, padding: '12px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="setting-label">Outer saturation</span>
                <span className="mono num" style={{ fontSize: '0.78125rem', fontWeight: 600, color: 'var(--ink-secondary)' }}>
                  {stick.outerDeadzone}%
                </span>
              </div>
              <input
                type="range"
                min={60}
                max={100}
                value={stick.outerDeadzone}
                className={accentColor === 'var(--secondary)' ? 'slider-secondary' : undefined}
                style={{ '--range-pct': `${((stick.outerDeadzone - 60) / 40) * 100}%` } as React.CSSProperties}
                aria-label={`${title} outer saturation`}
                onChange={(e) => onChange({ ...stick, outerDeadzone: Number(e.target.value) })}
              />
            </div>
          </div>
        </div>

        {/* Calm Setting Rows */}
        <div className="setting-list" style={{ borderTop: '1px solid var(--border-subtle)' }}>
          <div className="setting-row">
            <div className="setting-lead">
              <span className="setting-glyph">
                <GateShapeGlyph mode={stick.boundaryMode} size={16} />
              </span>
              <div className="setting-info">
                <span className="setting-label">Boundary gate</span>
                <span className="setting-desc">Circular radial range or square diagonal reach</span>
              </div>
            </div>
            <div className="seg" role="group" aria-label={`${title} boundary gate`}>
              <button
                type="button"
                className={`seg-btn ${stick.boundaryMode === 'circle' ? 'active' : ''}`}
                onClick={() => onChange({ ...stick, boundaryMode: 'circle' })}
              >
                <GateShapeGlyph mode="circle" size={13} />
                <span>Circle</span>
              </button>
              <button
                type="button"
                className={`seg-btn ${stick.boundaryMode === 'square' ? 'active' : ''}`}
                onClick={() => onChange({ ...stick, boundaryMode: 'square' })}
              >
                <GateShapeGlyph mode="square" size={13} />
                <span>Square</span>
              </button>
            </div>
          </div>

          <div className="setting-row toggle-row">
            <div className="setting-lead">
              <span className="setting-glyph">
                <AxisInvertGlyph axis="x" size={16} />
              </span>
              <div className="setting-info">
                <span className="setting-label">Invert horizontal axis</span>
                <span className="setting-desc">Flip left and right stick deflection</span>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={stick.invertX}
              aria-label={`Invert ${title} horizontal axis`}
              className="switch"
              onClick={() => onChange({ ...stick, invertX: !stick.invertX })}
            />
          </div>

          <div className="setting-row toggle-row">
            <div className="setting-lead">
              <span className="setting-glyph">
                <AxisInvertGlyph axis="y" size={16} />
              </span>
              <div className="setting-info">
                <span className="setting-label">Invert vertical axis</span>
                <span className="setting-desc">Flip up and down stick deflection</span>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={stick.invertY}
              aria-label={`Invert ${title} vertical axis`}
              className="switch"
              onClick={() => onChange({ ...stick, invertY: !stick.invertY })}
            />
          </div>
        </div>

        {!proMode && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ alignSelf: 'flex-start', paddingInline: 8 }}
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            {advancedOpen ? (
              <CaretDown size={14} />
            ) : (
              <CaretRight size={14} />
            )}
            Directional mode &amp; outer ring
          </button>
        )}

        {showAdvanced && (
          <div
            className="setting-list"
            style={{
              borderTop: '1px solid var(--border-subtle)',
              paddingTop: 8,
            }}
          >
            <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
              <div className="setting-info">
                <span className="setting-label">Directional mode</span>
                <span className="setting-desc">Switch between analog axes, discrete directions, or mouse pointer</span>
              </div>
              <div className="seg" style={{ width: '100%' }} role="group" aria-label={`${title} directional mode`}>
                {DIRECTIONAL_MODES.map((dm) => (
                  <button
                    key={dm.id}
                    type="button"
                    className={`seg-btn ${stick.directionalMode === dm.id ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => onChange({ ...stick, directionalMode: dm.id })}
                  >
                    {dm.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Mouse sensitivity</span>
                <span className="setting-desc">Pointer speed when Mouse mode is active</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={stick.mouseSensitivity}
                  aria-label={`${title} mouse sensitivity`}
                  style={{ width: 120 }}
                  onChange={(e) => onChange({ ...stick, mouseSensitivity: Number(e.target.value) })}
                />
                <span className="mono num" style={{ width: 32, textAlign: 'end', fontSize: 12.5, fontWeight: 600 }}>
                  {stick.mouseSensitivity}
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Outer ring threshold</span>
                <span className="setting-desc">Deflection needed to trigger the outer ring action</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={stick.outerRingThreshold}
                  aria-label={`${title} outer ring threshold`}
                  style={{ width: 120 }}
                  onChange={(e) => onChange({ ...stick, outerRingThreshold: Number(e.target.value) })}
                />
                <span className="mono num" style={{ width: 38, textAlign: 'end', fontSize: 12.5, fontWeight: 600 }}>
                  {stick.outerRingThreshold}%
                </span>
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-info">
                <span className="setting-label">Outer ring binding</span>
                <span className="setting-desc">Optional key or button (leave blank to disable)</span>
              </div>
              <input
                type="text"
                className="mono"
                placeholder="None"
                value={stick.outerRingKey}
                aria-label={`${title} outer ring binding`}
                style={{ width: 140 }}
                onChange={(e) => onChange({ ...stick, outerRingKey: e.target.value })}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  );
};

export const SticksView: React.FC<SticksViewProps> = ({
  mapping,
  onChangeMapping,
  onCommitMapping,
  proMode,
}) => {
  const [committing, setCommitting] = useState(false);

  const handleMirrorLeftToRight = () => {
    onChangeMapping({
      ...mapping,
      rightStick: {
        ...mapping.leftStick,
        points: clonePoints(mapping.leftStick.points),
      },
    });
  };

  const handleResetBoth = () => {
    const linear: StickConfig = {
      preset: 'default',
      points: clonePoints(STICK_CURVE_PRESETS.default),
      innerDeadzone: 4,
      outerDeadzone: 98,
      invertX: false,
      invertY: false,
      boundaryMode: 'circle',
      outerRingThreshold: 90,
      outerRingKey: '',
      directionalMode: 'analog',
      mouseSensitivity: 40,
    };
    onChangeMapping({
      ...mapping,
      leftStick: linear,
      rightStick: { ...linear, points: clonePoints(STICK_CURVE_PRESETS.default) },
    });
  };

  const handleCommit = async () => {
    setCommitting(true);
    try {
      await onCommitMapping(mapping);
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      <div className="studio-split-even">
        <StickPanel
          title="Left Stick"
          subtitle="Movement response curve, deadzone, and boundary gate"
          accentColor="var(--accent)"
          stick={mapping.leftStick}
          proMode={proMode}
          onChange={(leftStick) => onChangeMapping({ ...mapping, leftStick })}
        />
        <StickPanel
          title="Right Stick"
          subtitle="Camera aim response curve, deadzone, and boundary gate"
          accentColor="var(--secondary)"
          stick={mapping.rightStick}
          proMode={proMode}
          onChange={(rightStick) => onChangeMapping({ ...mapping, rightStick })}
        />
      </div>

      {/* Action Bar */}
      <div
        className="studio-surface"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          padding: '16px 22px',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" onClick={handleMirrorLeftToRight}>
            <ArrowsLeftRight size={14} />
            Mirror Left → Right
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleResetBoth}>
            <ArrowCounterClockwise size={14} />
            Reset to Linear
          </button>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={committing}
          title={proMode ? 'Write stick config (0xA4)' : undefined}
          onClick={() => void handleCommit()}
        >
          <Check size={15} />
          {committing ? 'Applying…' : 'Apply Stick Settings'}
        </button>
      </div>
    </div>
  );
};
