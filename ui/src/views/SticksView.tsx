import React, { useState } from 'react';
import { ArrowRightLeft, ChevronDown, ChevronRight, RotateCcw, Upload } from 'lucide-react';
import { CurveEditor } from '../components/CurveEditor';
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
  { id: 'mouse', label: 'Native Mouse' },
];

function clonePoints(pts: CurvePoint[]): CurvePoint[] {
  return pts.map((p) => ({ x: p.x, y: p.y }));
}

interface StickPanelProps {
  title: string;
  code: string;
  accentColor: string;
  stick: StickConfig;
  proMode: boolean;
  onChange: (next: StickConfig) => void;
}

const StickPanel: React.FC<StickPanelProps> = ({
  title,
  code,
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
    <section className="panel">
      <div className="panel-head">
        <div className="panel-head-left">
          <h2 className="panel-title">{title}</h2>
          <span className="panel-code">{code}</span>
        </div>
        <span className="chip chip-cobalt">{stick.preset.toUpperCase()}</span>
      </div>

      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="seg" style={{ width: '100%' }}>
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`seg-btn ${stick.preset === p.id ? 'active' : ''}`}
              style={{ flex: 1 }}
              onClick={() => setPreset(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <CurveEditor
          title={`${title.toUpperCase()} RESPONSE CURVE (4-PT)`}
          points={stick.points}
          innerDeadzone={stick.innerDeadzone}
          outerDeadzone={stick.outerDeadzone}
          accentColor={accentColor}
          onChange={(points) => onChange({ ...stick, preset: 'custom', points })}
        />

        <div className="field-row">
          <div>
            <div className="field-label">Inner Deadzone</div>
            <div className="field-hint">Center rest cutoff (0–40%)</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min={0}
              max={40}
              value={stick.innerDeadzone}
              style={{ width: 140 }}
              onChange={(e) => onChange({ ...stick, innerDeadzone: Number(e.target.value) })}
            />
            <span className="mono" style={{ width: 38, textAlign: 'right', fontWeight: 700 }}>
              {stick.innerDeadzone}%
            </span>
          </div>
        </div>

        <div className="field-row">
          <div>
            <div className="field-label">Outer Saturation</div>
            <div className="field-hint">Full-deflection threshold (60–100%)</div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="range"
              min={60}
              max={100}
              value={stick.outerDeadzone}
              style={{ width: 140 }}
              onChange={(e) => onChange({ ...stick, outerDeadzone: Number(e.target.value) })}
            />
            <span className="mono" style={{ width: 38, textAlign: 'right', fontWeight: 700 }}>
              {stick.outerDeadzone}%
            </span>
          </div>
        </div>

        <div className="field-row">
          <div>
            <div className="field-label">Boundary Gate</div>
            <div className="field-hint">Radial circular vs axial square clamp</div>
          </div>
          <div className="seg">
            <button
              type="button"
              className={`seg-btn ${stick.boundaryMode === 'circle' ? 'active' : ''}`}
              onClick={() => onChange({ ...stick, boundaryMode: 'circle' })}
            >
              Circle
            </button>
            <button
              type="button"
              className={`seg-btn ${stick.boundaryMode === 'square' ? 'active' : ''}`}
              onClick={() => onChange({ ...stick, boundaryMode: 'square' })}
            >
              Square
            </button>
          </div>
        </div>

        <div className="grid-2" style={{ gap: '0 16px' }}>
          <div className="field-row">
            <span className="field-label">Invert X Axis</span>
            <label className="switch">
              <input
                type="checkbox"
                checked={stick.invertX}
                onChange={(e) => onChange({ ...stick, invertX: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>
          <div className="field-row">
            <span className="field-label">Invert Y Axis</span>
            <label className="switch">
              <input
                type="checkbox"
                checked={stick.invertY}
                onChange={(e) => onChange({ ...stick, invertY: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>
        </div>

        {!proMode && (
          <button
            type="button"
            className="btn btn-sm"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            {advancedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            Advanced · Directional Mode &amp; Outer Ring
          </button>
        )}

        {showAdvanced && (
          <div
            style={{
              padding: 10,
              background: 'var(--surface-subtle)',
              border: '1px solid var(--rule-subtle)',
              borderRadius: 'var(--radius-sm)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div className="mono" style={{ fontSize: 10, fontWeight: 700, color: 'var(--ink-faint)' }}>
              ADVANCED · DIRECTIONAL &amp; OUTER RING
            </div>

            <div className="field">
              <span className="field-label">Directional Mode</span>
              <div className="seg" style={{ width: '100%' }}>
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

            <div className="field-row">
              <div>
                <div className="field-label">Mouse Sensitivity</div>
                <div className="field-hint">Used in Native Mouse mode (1–100)</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="range"
                  min={1}
                  max={100}
                  value={stick.mouseSensitivity}
                  style={{ width: 120 }}
                  onChange={(e) => onChange({ ...stick, mouseSensitivity: Number(e.target.value) })}
                />
                <span className="mono" style={{ width: 32, textAlign: 'right', fontWeight: 700 }}>
                  {stick.mouseSensitivity}
                </span>
              </div>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">Outer Ring Threshold</div>
                <div className="field-hint">Deflection % to fire outer ring key</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={stick.outerRingThreshold}
                  style={{ width: 120 }}
                  onChange={(e) => onChange({ ...stick, outerRingThreshold: Number(e.target.value) })}
                />
                <span className="mono" style={{ width: 38, textAlign: 'right', fontWeight: 700 }}>
                  {stick.outerRingThreshold}%
                </span>
              </div>
            </div>

            <div className="field-row">
              <div>
                <div className="field-label">Outer Ring Key Binding</div>
                <div className="field-hint">e.g. KEY_SHIFT, LS (leave blank to disable)</div>
              </div>
              <input
                type="text"
                className="mono"
                placeholder="NONE"
                value={stick.outerRingKey}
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
    <>
      <div className="grid-2">
        <StickPanel
          title="Left Stick (LS)"
          code="HALL-EFFECT · X/Y"
          accentColor="#1d4ed8"
          stick={mapping.leftStick}
          proMode={proMode}
          onChange={(leftStick) => onChangeMapping({ ...mapping, leftStick })}
        />
        <StickPanel
          title="Right Stick (RS)"
          code="HALL-EFFECT · X/Y"
          accentColor="#b23b12"
          stick={mapping.rightStick}
          proMode={proMode}
          onChange={(rightStick) => onChangeMapping({ ...mapping, rightStick })}
        />
      </div>

      <section className="panel">
        <div
          className="panel-body tight"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={handleMirrorLeftToRight}>
              <ArrowRightLeft size={13} />
              Mirror Left → Right
            </button>
            <button type="button" className="btn btn-sm" onClick={handleResetBoth}>
              <RotateCcw size={13} />
              Reset Both to Linear
            </button>
          </div>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={committing}
            onClick={() => void handleCommit()}
          >
            <Upload size={13} />
            {committing ? 'Writing 0xA4…' : 'Write Stick Config to Hardware (0xA4)'}
          </button>
        </div>
      </section>
    </>
  );
};
