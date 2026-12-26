import React, { useState } from 'react';
import { Compass, Lock, RotateCcw, Save, Unlock } from 'lucide-react';
import type { GyroConfig, MappingConfig } from '../types/api';

interface GyroViewProps {
  mapping: MappingConfig;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  proMode: boolean;
}

const OUTPUT_TARGETS: { id: GyroConfig['outputMode']; label: string; code: string }[] = [
  { id: 'right_stick', label: 'Right Stick', code: 'RS-XY' },
  { id: 'left_stick', label: 'Left Stick', code: 'LS-XY' },
  { id: 'mouse', label: 'Native Mouse', code: 'HID-REL' },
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

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Top Status Strip */}
      <div className="stat-strip">
        <div className="stat-cell">
          <div className="stat-label">IMU Gyro Engine</div>
          <div className="stat-value">{gyro.enabled ? 'ACTIVE' : 'BYPASS'}</div>
          <div className="stat-sub">6-axis hardware fusion</div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Output Target</div>
          <div className="stat-value">
            {OUTPUT_TARGETS.find((t) => t.id === gyro.outputMode)?.code ?? gyro.outputMode}
          </div>
          <div className="stat-sub">
            {OUTPUT_TARGETS.find((t) => t.id === gyro.outputMode)?.label}
          </div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Gain X / Y</div>
          <div className="stat-value">
            {gyro.sensitivityX} / {gyro.sensitivityY}
          </div>
          <div className="stat-sub">
            {proMode ? `${effectiveGainX}× / ${effectiveGainY}× deg/s` : 'Relative scale (1–100)'}
          </div>
        </div>
        <div className="stat-cell">
          <div className="stat-label">Filter / Tilt</div>
          <div className="stat-value">
            DZ {gyro.deadzone} · {gyro.tiltStickEnabled ? `±${deg}°` : 'OFF'}
          </div>
          <div className="stat-sub">
            {proMode ? `LPF ~${smoothingWindowMs} ms window` : `Smoothing ${gyro.smoothing}%`}
          </div>
        </div>
      </div>

      <div className="grid-split-even">
        {/* Left Panel: Routing & Precision Calibration */}
        <section className={`panel ${gyro.enabled ? 'armed' : ''}`}>
          <div className="panel-head">
            <div className="panel-head-left">
              <span className="panel-code">IMU-01</span>
              <h2 className="panel-title">Gyro Aiming & Calibration</h2>
            </div>
            <span className={`chip ${gyro.enabled ? 'chip-cobalt' : ''}`}>
              {gyro.enabled ? 'ENABLED' : 'DISABLED'}
            </span>
          </div>

          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* Master Enable */}
            <div className="field-row">
              <div>
                <div className="field-label">Master Gyro Enable</div>
                <div className="field-hint">Route onboard 6-axis IMU pitch/yaw into slot mapping</div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={gyro.enabled}
                  onChange={(e) => updateGyro({ enabled: e.target.checked })}
                />
                <span className="switch-track" />
              </label>
            </div>

            {/* Output Target */}
            <div className="field">
              <span className="field-label">Output Target</span>
              <div className="seg" role="group" aria-label="Gyro output target">
                {OUTPUT_TARGETS.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    className={`seg-btn ${gyro.outputMode === target.id ? 'active' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => updateGyro({ outputMode: target.id })}
                  >
                    {target.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Activation Mode & Button */}
            <div className="field">
              <span className="field-label">Activation Mode</span>
              <div className="seg" role="group" aria-label="Gyro activation mode">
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

            <div className="field" style={{ opacity: gyro.activationMode === 'always' ? 0.5 : 1 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="field-label">Activation Button</span>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                  {gyro.activationMode === 'always' ? 'Ignored in Always On' : `Trigger: ${gyro.activationButton}`}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 5 }}>
                {ACTIVATION_BUTTONS.map((btn) => {
                  const active = gyro.activationButton === btn;
                  return (
                    <button
                      key={btn}
                      type="button"
                      disabled={gyro.activationMode === 'always'}
                      className={`btn btn-sm ${active ? 'btn-primary' : ''}`}
                      style={{ justifyContent: 'center', fontFamily: 'var(--font-mono)' }}
                      onClick={() => updateGyro({ activationButton: btn })}
                    >
                      {btn}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Precision Sliders */}
            <div
              style={{
                borderTop: '1px solid var(--rule-subtle)',
                paddingTop: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="field-label">Axis Sensitivity (1–100)</span>
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 11.5,
                    color: 'var(--ink-secondary)',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={lockRatio}
                    onChange={(e) => {
                      const nextLock = e.target.checked;
                      setLockRatio(nextLock);
                      if (nextLock) {
                        updateGyro({ sensitivityY: gyro.sensitivityX });
                      }
                    }}
                  />
                  {lockRatio ? <Lock size={12} /> : <Unlock size={12} />}
                  Lock X/Y Ratio
                </label>
              </div>

              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="field-label">Sensitivity X (Yaw / Horizontal)</span>
                  <span className="mono num" style={{ fontSize: 11 }}>
                    {gyro.sensitivityX}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  step={1}
                  value={gyro.sensitivityX}
                  onChange={(e) => handleSensitivityChange('x', Number(e.target.value))}
                />
              </div>

              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="field-label">Sensitivity Y (Pitch / Vertical)</span>
                  <span className="mono num" style={{ fontSize: 11 }}>
                    {gyro.sensitivityY}
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={100}
                  step={1}
                  value={gyro.sensitivityY}
                  onChange={(e) => handleSensitivityChange('y', Number(e.target.value))}
                />
              </div>

              <div className="grid-2" style={{ gap: 10 }}>
                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Micro-Jitter Deadzone</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {gyro.deadzone}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={30}
                    step={1}
                    value={gyro.deadzone}
                    onChange={(e) => updateGyro({ deadzone: Number(e.target.value) })}
                  />
                </div>

                <div className="field">
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="field-label">Response Smoothing</span>
                    <span className="mono num" style={{ fontSize: 11 }}>
                      {gyro.smoothing}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={gyro.smoothing}
                    onChange={(e) => updateGyro({ smoothing: Number(e.target.value) })}
                  />
                </div>
              </div>

              <div className="grid-2" style={{ gap: 10, paddingTop: 4 }}>
                <div className="field-row" style={{ borderBottom: 'none', padding: '4px 0' }}>
                  <span className="field-label">Invert X Axis</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={gyro.invertX}
                      onChange={(e) => updateGyro({ invertX: e.target.checked })}
                    />
                    <span className="switch-track" />
                  </label>
                </div>
                <div className="field-row" style={{ borderBottom: 'none', padding: '4px 0' }}>
                  <span className="field-label">Invert Y Axis</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={gyro.invertY}
                      onChange={(e) => updateGyro({ invertY: e.target.checked })}
                    />
                    <span className="switch-track" />
                  </label>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Panel: Tilt-to-Stick Inclinometer */}
        <section className="panel">
          <div className="panel-head">
            <div className="panel-head-left">
              <span className="panel-code">IMU-02</span>
              <h2 className="panel-title">Tilt-to-Stick Inclinometer</h2>
            </div>
            <span className={`chip ${gyro.tiltStickEnabled ? 'chip-ok' : ''}`}>
              {gyro.tiltStickEnabled ? `±${deg}° ACTIVE` : 'OFF'}
            </span>
          </div>

          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field-row">
              <div>
                <div className="field-label">Tilt Stick Enable</div>
                <div className="field-hint">
                  Maps roll/pitch inclination beyond threshold cone directly to directional stick deflection
                </div>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={gyro.tiltStickEnabled}
                  onChange={(e) => updateGyro({ tiltStickEnabled: e.target.checked })}
                />
                <span className="switch-track" />
              </label>
            </div>

            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="field-label">Tilt Threshold Angle</span>
                <span className="mono num" style={{ fontSize: 12, fontWeight: 600, color: 'var(--cobalt)' }}>
                  ±{deg}°
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={60}
                step={1}
                value={deg}
                onChange={(e) => updateGyro({ tiltThresholdDeg: Number(e.target.value) })}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--ink-faint)' }} className="mono">
                <span>5° (Sensitive)</span>
                <span>30° (Balanced)</span>
                <span>60° (Wide Throw)</span>
              </div>
            </div>

            {/* Orthographic SVG Inclinometer Schematic */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  ORTHOGRAPHIC ROLL / INCLINATION CONE
                </span>
                <span className="mono num" style={{ fontSize: 10.5, color: 'var(--cobalt)' }}>
                  SPAN {deg * 2}°
                </span>
              </div>

              <svg
                viewBox="0 0 340 220"
                className="blueprint-plot"
                style={{ width: '100%', height: 'auto', display: 'block' }}
                role="img"
                aria-label={`Inclinometer threshold cone at plus or minus ${deg} degrees`}
              >
                {/* Reference concentric arcs */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius}
                  fill="none"
                  stroke="#cbd5e1"
                  strokeWidth={1}
                  strokeDasharray="3 3"
                />
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius * 0.55}
                  fill="none"
                  stroke="#e2e8f0"
                  strokeWidth={1}
                />

                {/* Crosshair axes */}
                <line x1={cx - radius - 18} y1={cy} x2={cx + radius + 18} y2={cy} stroke="#94a3b8" strokeWidth={1} />
                <line x1={cx} y1={cy - radius - 12} x2={cx} y2={cy + radius + 12} stroke="#cbd5e1" strokeWidth={1} strokeDasharray="2 3" />

                {/* Degree tick marks at 15, 30, 45, 60 deg */}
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
                      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#94a3b8" strokeWidth={1} />
                      <line x1={lx1} y1={y1} x2={lx2} y2={y2} stroke="#94a3b8" strokeWidth={1} />
                      <text
                        x={cx + Math.cos(mr) * (radius + 16)}
                        y={cy - Math.sin(mr) * (radius + 16) + 3}
                        fontSize={8.5}
                        fontFamily="JetBrains Mono, monospace"
                        fill="#64748b"
                        textAnchor="middle"
                      >
                        {mark}°
                      </text>
                    </g>
                  );
                })}

                {/* Active Threshold Cone (Left + Right wedges) */}
                <path
                  d={`M ${cx} ${cy} L ${rightEndX.toFixed(1)} ${rightEndY.toFixed(1)} A ${radius} ${radius} 0 0 1 ${rightLowX.toFixed(1)} ${rightLowY.toFixed(1)} Z`}
                  fill={gyro.tiltStickEnabled ? 'rgba(29, 78, 216, 0.14)' : 'rgba(148, 163, 184, 0.14)'}
                  stroke={gyro.tiltStickEnabled ? '#1d4ed8' : '#94a3b8'}
                  strokeWidth={1.5}
                />
                <path
                  d={`M ${cx} ${cy} L ${leftEndX.toFixed(1)} ${leftEndY.toFixed(1)} A ${radius} ${radius} 0 0 0 ${leftLowX.toFixed(1)} ${leftLowY.toFixed(1)} Z`}
                  fill={gyro.tiltStickEnabled ? 'rgba(29, 78, 216, 0.14)' : 'rgba(148, 163, 184, 0.14)'}
                  stroke={gyro.tiltStickEnabled ? '#1d4ed8' : '#94a3b8'}
                  strokeWidth={1.5}
                />

                {/* Controller Chassis Silhouette Bar (level horizon) */}
                <rect
                  x={cx - 46}
                  y={cy - 5}
                  width={92}
                  height={10}
                  rx={2}
                  fill="#ffffff"
                  stroke="#0f172a"
                  strokeWidth={1.5}
                />
                <circle cx={cx} cy={cy} r={3.5} fill={gyro.tiltStickEnabled ? '#b23b12' : '#4e6278'} />

                {/* Telemetry Callouts */}
                <text
                  x={12}
                  y={20}
                  fontSize={9.5}
                  fontFamily="JetBrains Mono, monospace"
                  fill="#334155"
                >
                  DATUM: HORIZON 0.0°
                </text>
                <text
                  x={328}
                  y={20}
                  fontSize={9.5}
                  fontFamily="JetBrains Mono, monospace"
                  fill={gyro.tiltStickEnabled ? '#1d4ed8' : '#64748b'}
                  textAnchor="end"
                >
                  THRESH: ±{deg}.0°
                </text>
                <text
                  x={cx}
                  y={208}
                  fontSize={9.5}
                  fontFamily="JetBrains Mono, monospace"
                  fill="#475569"
                  textAnchor="middle"
                >
                  {gyro.tiltStickEnabled
                    ? `FULL DEFLECTION BEYOND ±${deg}° ROLL`
                    : 'TILT-TO-STICK STANDBY'}
                </text>
              </svg>
            </div>

            {proMode && (
              <div className="banner info" style={{ marginTop: 2 }}>
                <Compass size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  IMU calibration offsets are stored in controller flash. If gyro drift appears in{' '}
                  <span className="mono">Native Mouse</span> mode, place the controller flat and run{' '}
                  <strong>Gyro Calibration</strong> in Live Input &amp; Cal.
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Action Bar */}
      <section className="panel">
        <div
          className="panel-body tight"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span className="mono num" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
            XMUL GYRO · {gyro.enabled ? 'ON' : 'OFF'} · {gyro.outputMode.toUpperCase()} · ACT={gyro.activationMode.toUpperCase()}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button type="button" className="btn" onClick={handleResetDefaults}>
              <RotateCcw size={14} />
              Reset Calibration
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={committing}
              onClick={handleCommit}
            >
              <Save size={14} />
              {committing ? 'Writing 0xA4…' : 'Write Gyro Config to Hardware (0xA4)'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
