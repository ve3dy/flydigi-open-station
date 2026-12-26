import React, { useState } from 'react';
import {
  ArrowCounterClockwise,
  Check,
  Compass,
  Link,
  LinkBreak,
} from '@phosphor-icons/react';
import {
  AxisInvertGlyph,
  GyroGimbalGlyph,
  GyroOutputGlyph,
  TiltAngleGlyph,
} from '../components/FeatureGlyphs';
import type { GyroConfig, MappingConfig } from '../types/api';

interface GyroViewProps {
  mapping: MappingConfig;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  proMode: boolean;
}

const OUTPUT_TARGETS: { id: GyroConfig['outputMode']; label: string; shortLabel: string }[] = [
  { id: 'right_stick', label: 'Right Stick', shortLabel: 'Right Stick' },
  { id: 'left_stick', label: 'Left Stick', shortLabel: 'Left Stick' },
  { id: 'mouse', label: 'Native Mouse', shortLabel: 'Mouse' },
];

const ACTIVATION_MODES: { id: GyroConfig['activationMode']; label: string }[] = [
  { id: 'always', label: 'Always On' },
  { id: 'hold_button', label: 'Hold Button' },
  { id: 'toggle_button', label: 'Toggle Button' },
];

const ACTIVATION_BUTTONS = ['LT', 'LB', 'RT', 'RB', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'LS', 'RS'] as const;

export const GyroView: React.FC<GyroViewProps> = ({
  mapping,
  onChangeMapping,
  onCommitMapping,
  proMode,
}) => {
  const [lockRatio, setLockRatio] = useState(
    mapping.gyro.sensitivityX === mapping.gyro.sensitivityY,
  );
  const [committing, setCommitting] = useState(false);

  const gyro = mapping.gyro;

  const updateGyro = (patch: Partial<GyroConfig>) => {
    onChangeMapping({
      ...mapping,
      gyro: {
        ...mapping.gyro,
        ...patch,
      },
    });
  };

  const handleSensitivityChange = (axis: 'x' | 'y', value: number) => {
    if (lockRatio) {
      updateGyro({ sensitivityX: value, sensitivityY: value });
    } else if (axis === 'x') {
      updateGyro({ sensitivityX: value });
    } else {
      updateGyro({ sensitivityY: value });
    }
  };

  const handleCommit = async () => {
    setCommitting(true);
    try {
      await onCommitMapping(mapping);
    } finally {
      setCommitting(false);
    }
  };

  const handleResetDefaults = () => {
    updateGyro({
      sensitivityX: 45,
      sensitivityY: 45,
      deadzone: 2,
      smoothing: 20,
      invertX: false,
      invertY: false,
      tiltThresholdDeg: 25,
    });
    setLockRatio(true);
  };

  // Orthographic SVG inclinometer geometry
  const cx = 170;
  const cy = 122;
  const radius = 86;
  const deg = Math.max(5, Math.min(60, gyro.tiltThresholdDeg));
  const rad = (deg * Math.PI) / 180;
  const leftEndX = cx - Math.cos(rad) * radius;
  const leftEndY = cy - Math.sin(rad) * radius;
  const rightEndX = cx + Math.cos(rad) * radius;
  const rightEndY = cy - Math.sin(rad) * radius;
  const leftLowX = cx - Math.cos(rad) * radius;
  const leftLowY = cy + Math.sin(rad) * radius;
  const rightLowX = cx + Math.cos(rad) * radius;
  const rightLowY = cy + Math.sin(rad) * radius;

  // Derived telemetry metrics for Pro mode
  const effectiveGainX = (gyro.sensitivityX * 0.08).toFixed(2);
  const effectiveGainY = (gyro.sensitivityY * 0.08).toFixed(2);
  const smoothingWindowMs = Math.round(gyro.smoothing * 0.35);
  const activeOutput = OUTPUT_TARGETS.find((t) => t.id === gyro.outputMode);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* Calm Overview Strip */}
      <div className="stat-strip">
        <div className="stat-cell">
          <div className="stat-label">Motion Aiming</div>
          <div className="stat-value">{gyro.enabled ? 'Active' : 'Off'}</div>
          <div className="stat-sub">6-axis motion sensor</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Output Target</div>
          <div className="stat-value">{activeOutput?.shortLabel ?? gyro.outputMode}</div>
          <div className="stat-sub">
            {gyro.activationMode === 'always'
              ? 'Always active'
              : `${gyro.activationMode === 'hold_button' ? 'Hold' : 'Toggle'} ${gyro.activationButton}`}
          </div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Sensitivity X / Y</div>
          <div className="stat-value num">
            {gyro.sensitivityX} / {gyro.sensitivityY}
          </div>
          <div className="stat-sub">
            {proMode ? `${effectiveGainX}× / ${effectiveGainY}× deg/s` : 'Horizontal and vertical scale'}
          </div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Filter &amp; Tilt</div>
          <div className="stat-value num">
            {gyro.smoothing}% · {gyro.tiltStickEnabled ? `±${deg}°` : 'Off'}
          </div>
          <div className="stat-sub">
            {proMode ? `LPF ~${smoothingWindowMs} ms · DZ ${gyro.deadzone}` : `Deadzone ${gyro.deadzone}`}
          </div>
        </div>
      </div>

      <div className="studio-split-even">
        {/* Left Column: Motion Aiming */}
        <section className="studio-section">
          <div className="studio-section-head">
            <div>
              <h2 className="studio-section-title">Motion Aiming</h2>
              <p className="studio-section-sub">Fine aim with controller tilt and rotation</p>
            </div>
            <span className={`chip ${gyro.enabled ? 'chip-cobalt' : ''}`}>
              {gyro.enabled ? 'Enabled' : 'Off'}
            </span>
          </div>

          <div className="studio-surface">
            <div className="setting-list">
              {/* Enable Motion Aim */}
              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className={`setting-glyph ${gyro.enabled ? 'accent' : ''}`}>
                    <GyroGimbalGlyph size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Enable Motion Aim</span>
                    <span className="setting-desc">Translate controller movement into camera or cursor input</span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={gyro.enabled}
                  aria-label="Enable Motion Aim"
                  className="switch"
                  onClick={() => updateGyro({ enabled: !gyro.enabled })}
                />
              </div>

              {/* Output Target */}
              <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div className="setting-info">
                  <span className="setting-label">Output Target</span>
                  <span className="setting-desc">Choose which input receives motion aiming</span>
                </div>
                <div className="seg" style={{ width: '100%' }} role="group" aria-label="Motion output target">
                  {OUTPUT_TARGETS.map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      className={`seg-btn ${gyro.outputMode === target.id ? 'active' : ''}`}
                      style={{ flex: 1 }}
                      onClick={() => updateGyro({ outputMode: target.id })}
                    >
                      <GyroOutputGlyph mode={target.id} size={14} />
                      <span>{target.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Activation Mode */}
              <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div className="setting-info">
                  <span className="setting-label">Activation Mode</span>
                  <span className="setting-desc">Control when motion aiming engages</span>
                </div>
                <div className="seg" style={{ width: '100%' }} role="group" aria-label="Motion activation mode">
                  {ACTIVATION_MODES.map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      className={`seg-btn ${gyro.activationMode === mode.id ? 'active' : ''}`}
                      style={{ flex: 1 }}
                      onClick={() => updateGyro({ activationMode: mode.id })}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Activation Button Pills */}
              <div
                className="setting-row"
                style={{
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: 10,
                  opacity: gyro.activationMode === 'always' ? 0.48 : 1,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="setting-label">Activation Button</span>
                  <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    {gyro.activationMode === 'always'
                      ? 'Not needed in Always On'
                      : `Active on ${gyro.activationButton}`}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 }}>
                  {ACTIVATION_BUTTONS.map((btn) => {
                    const active = gyro.activationButton === btn;
                    return (
                      <button
                        key={btn}
                        type="button"
                        disabled={gyro.activationMode === 'always'}
                        aria-pressed={active}
                        className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                        style={{
                          justifyContent: 'center',
                          fontFamily: 'var(--font-mono)',
                          padding: '6px 4px',
                          fontSize: 11.5,
                        }}
                        onClick={() => updateGyro({ activationButton: btn })}
                      >
                        {btn}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sensitivity Header + Sliders */}
              <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div className="setting-info">
                    <span className="setting-label">Axis Sensitivity</span>
                    <span className="setting-desc">Adjust horizontal and vertical response speed</span>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-sm ${lockRatio ? 'btn-accent' : ''}`}
                    aria-pressed={lockRatio}
                    onClick={() => {
                      const nextLock = !lockRatio;
                      setLockRatio(nextLock);
                      if (nextLock) {
                        updateGyro({ sensitivityY: gyro.sensitivityX });
                      }
                    }}
                  >
                    {lockRatio ? (
                      <Link size={14} aria-hidden="true" />
                    ) : (
                      <LinkBreak size={14} aria-hidden="true" />
                    )}
                    <span>{lockRatio ? 'Linked' : 'Not linked'}</span>
                  </button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-secondary)' }}>
                        Horizontal (X)
                      </span>
                      <span className="mono num" style={{ fontSize: 12.5, fontWeight: 600 }}>
                        {gyro.sensitivityX}
                        {proMode ? ` (${effectiveGainX}×)` : ''}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      step={1}
                      value={gyro.sensitivityX}
                      style={{ '--range-pct': `${((gyro.sensitivityX - 1) / 99) * 100}%` } as React.CSSProperties}
                      aria-label="Horizontal sensitivity"
                      onChange={(e) => handleSensitivityChange('x', Number(e.target.value))}
                    />
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.8125rem', fontWeight: 500, color: 'var(--ink-secondary)' }}>
                        Vertical (Y)
                      </span>
                      <span className="mono num" style={{ fontSize: '0.78125rem', fontWeight: 600 }}>
                        {gyro.sensitivityY}
                        {proMode ? ` (${effectiveGainY}×)` : ''}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      step={1}
                      value={gyro.sensitivityY}
                      style={{ '--range-pct': `${((gyro.sensitivityY - 1) / 99) * 100}%` } as React.CSSProperties}
                      aria-label="Vertical sensitivity"
                      onChange={(e) => handleSensitivityChange('y', Number(e.target.value))}
                    />
                  </div>
                </div>
              </div>

              {/* Deadzone & Smoothing */}
              <div className="setting-row">
                <div className="setting-info">
                  <span className="setting-label">Steadiness deadzone</span>
                  <span className="setting-desc">Filter subtle hand tremor at rest</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <input
                    type="range"
                    min={0}
                    max={30}
                    step={1}
                    value={gyro.deadzone}
                    aria-label="Steadiness deadzone"
                    style={{ width: 136, '--range-pct': `${(gyro.deadzone / 30) * 100}%` } as React.CSSProperties}
                    onChange={(e) => updateGyro({ deadzone: Number(e.target.value) })}
                  />
                  <span className="mono num" style={{ width: 38, textAlign: 'end', fontSize: '0.78125rem', fontWeight: 600 }}>
                    {gyro.deadzone}
                  </span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-info">
                  <span className="setting-label">Response smoothing</span>
                  <span className="setting-desc">
                    {proMode
                      ? `Low-pass filter (~${smoothingWindowMs} ms window)`
                      : 'Smooth small micro-movements for steadier tracking'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={gyro.smoothing}
                    aria-label="Response smoothing"
                    style={{ width: 136, '--range-pct': `${gyro.smoothing}%` } as React.CSSProperties}
                    onChange={(e) => updateGyro({ smoothing: Number(e.target.value) })}
                  />
                  <span className="mono num" style={{ width: 38, textAlign: 'end', fontSize: 12.5, fontWeight: 600 }}>
                    {gyro.smoothing}%
                  </span>
                </div>
              </div>

              {/* Invert X / Y */}
              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <AxisInvertGlyph axis="x" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Invert horizontal axis</span>
                    <span className="setting-desc">Reverse left and right motion aim</span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={gyro.invertX}
                  aria-label="Invert horizontal axis"
                  className="switch"
                  onClick={() => updateGyro({ invertX: !gyro.invertX })}
                />
              </div>

              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className="setting-glyph">
                    <AxisInvertGlyph axis="y" size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Invert vertical axis</span>
                    <span className="setting-desc">Reverse up and down motion aim</span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={gyro.invertY}
                  aria-label="Invert vertical axis"
                  className="switch"
                  onClick={() => updateGyro({ invertY: !gyro.invertY })}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Right Column: Tilt-to-Stick Inclinometer */}
        <section className="studio-section">
          <div className="studio-section-head">
            <div>
              <h2 className="studio-section-title">Tilt-to-Stick</h2>
              <p className="studio-section-sub">Lean the controller to steer or peek</p>
            </div>
            <span className={`chip ${gyro.tiltStickEnabled ? 'chip-ok' : ''}`}>
              {gyro.tiltStickEnabled ? `±${deg}° Active` : 'Off'}
            </span>
          </div>

          <div className="studio-surface">
            <div className="setting-list">
              <div className="setting-row toggle-row">
                <div className="setting-lead">
                  <span className={`setting-glyph ${gyro.tiltStickEnabled ? 'accent' : ''}`}>
                    <TiltAngleGlyph size={16} />
                  </span>
                  <div className="setting-info">
                    <span className="setting-label">Enable Tilt-to-Stick</span>
                    <span className="setting-desc">
                      Map controller tilt past the threshold angle directly to stick deflection
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={gyro.tiltStickEnabled}
                  aria-label="Enable Tilt-to-Stick"
                  className="switch"
                  onClick={() => updateGyro({ tiltStickEnabled: !gyro.tiltStickEnabled })}
                />
              </div>

              <div className="setting-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="setting-label">Tilt threshold angle</span>
                  <span
                    className="mono num"
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: gyro.tiltStickEnabled ? 'var(--accent)' : 'var(--ink-secondary)',
                    }}
                  >
                    ±{deg}°
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={60}
                  step={1}
                  value={deg}
                  aria-label="Tilt threshold angle"
                  onChange={(e) => updateGyro({ tiltThresholdDeg: Number(e.target.value) })}
                />
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    color: 'var(--ink-faint)',
                  }}
                >
                  <span>5° Sensitive</span>
                  <span>30° Balanced</span>
                  <span>60° Wide Throw</span>
                </div>
              </div>
            </div>

            {/* Clean Inclinometer Stage */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                  Inclination preview
                </span>
                <span className="mono num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                  Total span {deg * 2}°
                </span>
              </div>

              <svg
                viewBox="0 0 340 220"
                className="blueprint-plot"
                style={{ width: '100%', height: 'auto', display: 'block', background: 'var(--plot-bg)' }}
                role="img"
                aria-label={`Inclinometer threshold cone at plus or minus ${deg} degrees`}
              >
                {/* Concentric reference rings */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius}
                  fill="none"
                  stroke="var(--plot-axis)"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius * 0.55}
                  fill="none"
                  stroke="var(--plot-grid)"
                  strokeWidth={1}
                />

                {/* Crosshair axes */}
                <line
                  x1={cx - radius - 18}
                  y1={cy}
                  x2={cx + radius + 18}
                  y2={cy}
                  stroke="var(--plot-axis)"
                  strokeWidth={1}
                />
                <line
                  x1={cx}
                  y1={cy - radius - 12}
                  x2={cx}
                  y2={cy + radius + 12}
                  stroke="var(--plot-grid)"
                  strokeWidth={1}
                  strokeDasharray="2 3"
                />

                {/* Degree tick marks */}
                {[15, 30, 45, 60].map((mark) => {
                  const mr = (mark * Math.PI) / 180;
                  const x1 = cx + Math.cos(mr) * (radius - 4);
                  const y1 = cy - Math.sin(mr) * (radius - 4);
                  const x2 = cx + Math.cos(mr) * (radius + 5);
                  const y2 = cy - Math.sin(mr) * (radius + 5);
                  const lx1 = cx - Math.cos(mr) * (radius - 4);
                  const lx2 = cx - Math.cos(mr) * (radius + 5);
                  return (
                    <g key={mark}>
                      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--plot-axis)" strokeWidth={1} />
                      <line x1={lx1} y1={y1} x2={lx2} y2={y2} stroke="var(--plot-axis)" strokeWidth={1} />
                      <text
                        x={cx + Math.cos(mr) * (radius + 16)}
                        y={cy - Math.sin(mr) * (radius + 16) + 3}
                        fontSize={9}
                        fontFamily="var(--font-mono)"
                        fill="var(--plot-label)"
                        textAnchor="middle"
                      >
                        {mark}°
                      </text>
                    </g>
                  );
                })}

                {/* Active Threshold Cones (Left = accent, Right = secondary) */}
                <path
                  d={`M ${cx} ${cy} L ${leftEndX.toFixed(1)} ${leftEndY.toFixed(1)} A ${radius} ${radius} 0 0 0 ${leftLowX.toFixed(1)} ${leftLowY.toFixed(1)} Z`}
                  fill={gyro.tiltStickEnabled ? 'var(--accent-soft)' : 'var(--surface-muted)'}
                  fillOpacity={gyro.tiltStickEnabled ? 1 : 0.45}
                  stroke={gyro.tiltStickEnabled ? 'var(--accent)' : 'var(--plot-axis)'}
                  strokeWidth={1.5}
                />
                <path
                  d={`M ${cx} ${cy} L ${rightEndX.toFixed(1)} ${rightEndY.toFixed(1)} A ${radius} ${radius} 0 0 1 ${rightLowX.toFixed(1)} ${rightLowY.toFixed(1)} Z`}
                  fill={gyro.tiltStickEnabled ? 'var(--secondary-soft)' : 'var(--surface-muted)'}
                  fillOpacity={gyro.tiltStickEnabled ? 1 : 0.45}
                  stroke={gyro.tiltStickEnabled ? 'var(--secondary)' : 'var(--plot-axis)'}
                  strokeWidth={1.5}
                />

                {/* Controller Chassis Level Bar */}
                <rect
                  x={cx - 46}
                  y={cy - 5}
                  width={92}
                  height={10}
                  rx={5}
                  fill="var(--chassis-fill)"
                  stroke="var(--chassis-stroke)"
                  strokeWidth={1.5}
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={3.5}
                  fill={gyro.tiltStickEnabled ? 'var(--accent)' : 'var(--plot-label)'}
                />

                {/* Clean Stage Labels */}
                <text
                  x={14}
                  y={20}
                  fontSize={10}
                  fontFamily="var(--font-sans)"
                  fill="var(--plot-label)"
                >
                  Horizon 0°
                </text>
                <text
                  x={326}
                  y={20}
                  fontSize={10}
                  fontFamily="var(--font-mono)"
                  fill={gyro.tiltStickEnabled ? 'var(--accent)' : 'var(--plot-label)'}
                  textAnchor="end"
                >
                  ±{deg}°
                </text>
                <text
                  x={cx}
                  y={206}
                  fontSize={10}
                  fontFamily="var(--font-sans)"
                  fill={gyro.tiltStickEnabled ? 'var(--ink-secondary)' : 'var(--plot-label)'}
                  textAnchor="middle"
                >
                  {gyro.tiltStickEnabled
                    ? `Full deflection beyond ±${deg}° tilt`
                    : 'Tilt-to-Stick standby'}
                </text>
              </svg>
            </div>

            {proMode && (
              <div className="banner info">
                <Compass size={15} style={{ flexShrink: 0 }} />
                <div>
                  IMU calibration offsets are stored in controller flash. If gyro drift appears in{' '}
                  <span className="mono">Native Mouse</span> mode, place the controller flat and run{' '}
                  <strong>Gyro Calibration</strong> in Diagnostics.
                </div>
              </div>
            )}
          </div>
        </section>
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
        <button type="button" className="btn btn-ghost btn-sm" onClick={handleResetDefaults}>
          <ArrowCounterClockwise size={14} />
          Reset Defaults
        </button>

        <button
          type="button"
          className="btn btn-primary"
          disabled={committing}
          title={proMode ? 'Write gyro config (0xA4)' : undefined}
          onClick={() => void handleCommit()}
        >
          <Check size={15} />
          {committing ? 'Applying…' : 'Apply Motion Settings'}
        </button>
      </div>
    </div>
  );
};
