import React, { useState } from 'react';
import { AlertTriangle, Palette, Play, Plus, Save, Square, Trash2, Vibrate } from 'lucide-react';
import { api } from '../api/client';
import type { LightingConfig, LightingEffect, MappingConfig, RgbStop, VibrationConfig } from '../types/api';

interface LightingViewProps {
  lighting: LightingConfig;
  mapping: MappingConfig;
  onChangeLighting: (next: LightingConfig) => void;
  onCommitLighting: (next: LightingConfig) => Promise<void>;
  onChangeMapping: (next: MappingConfig) => void;
  onCommitMapping: (next: MappingConfig) => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'ok' | 'warn' | 'err') => void;
}

const EFFECTS: { id: LightingEffect; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'solid', label: 'Solid' },
  { id: 'breathing', label: 'Breathing' },
  { id: 'gradient', label: 'Gradient' },
  { id: 'streaming', label: 'Streaming' },
  { id: 'default', label: 'Default' },
];

const ARCHITECTURAL_PRESETS: { name: string; effect: LightingEffect; colors: RgbStop[] }[] = [
  {
    name: 'Prussian Blueprint',
    effect: 'gradient',
    colors: [
      { r: 29, g: 78, b: 216 },
      { r: 96, g: 165, b: 250 },
    ],
  },
  {
    name: 'Vermilion Signal',
    effect: 'breathing',
    colors: [
      { r: 200, g: 75, b: 31 },
      { r: 245, g: 158, b: 11 },
    ],
  },
  {
    name: 'Emerald Telemetry',
    effect: 'solid',
    colors: [{ r: 4, g: 120, b: 87 }],
  },
  {
    name: 'Tri-Band Spectrum',
    effect: 'streaming',
    colors: [
      { r: 29, g: 78, b: 216 },
      { r: 4, g: 120, b: 87 },
      { r: 200, g: 75, b: 31 },
    ],
  },
];

const BIND_MODES: { id: VibrationConfig['triggerBindMode']; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'native', label: 'Native' },
  { id: 'follow_grip', label: 'Follow Grip' },
  { id: 'follow_trigger_press', label: 'Follow Trigger Press' },
];

const BURST_DURATIONS = [200, 500, 1000] as const;

function rgbToHex(c: RgbStop): string {
  const r = Math.max(0, Math.min(255, Math.round(c.r))).toString(16).padStart(2, '0');
  const g = Math.max(0, Math.min(255, Math.round(c.g))).toString(16).padStart(2, '0');
  const b = Math.max(0, Math.min(255, Math.round(c.b))).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`.toUpperCase();
}

function hexToRgb(hex: string): RgbStop {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 29, g: 78, b: 216 };
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return {
    r: Number.isNaN(r) ? 0 : r,
    g: Number.isNaN(g) ? 0 : g,
    b: Number.isNaN(b) ? 0 : b,
  };
}

export const LightingView: React.FC<LightingViewProps> = ({
  lighting,
  mapping,
  onChangeLighting,
  onCommitLighting,
  onChangeMapping,
  onCommitMapping,
  onToast,
}) => {
  const [committingLight, setCommittingLight] = useState(false);
  const [committingVib, setCommittingVib] = useState(false);
  const [burstMs, setBurstMs] = useState<number>(500);
  const [rumbling, setRumbling] = useState(false);

  const vib = mapping.vibration;
  const vcmActive = mapping.leftTrigger.vcmEnabled || mapping.rightTrigger.vcmEnabled;
  const hasVcmConflict = vcmActive && vib.triggerBindMode !== 'none';

  const updateLighting = (patch: Partial<LightingConfig>) => {
    onChangeLighting({ ...lighting, ...patch });
  };

  const updateVibration = (patch: Partial<VibrationConfig>) => {
    onChangeMapping({
      ...mapping,
      vibration: { ...mapping.vibration, ...patch },
    });
  };

  const updateStop = (index: number, hex: string) => {
    const nextColors = lighting.colors.map((c, idx) => (idx === index ? hexToRgb(hex) : c));
    updateLighting({ colors: nextColors });
  };

  const addStop = () => {
    if (lighting.colors.length >= 4) return;
    const fallbacks: RgbStop[] = [
      { r: 29, g: 78, b: 216 },
      { r: 200, g: 75, b: 31 },
      { r: 4, g: 120, b: 87 },
      { r: 109, g: 40, b: 217 },
    ];
    const nextColor = fallbacks[lighting.colors.length % fallbacks.length];
    updateLighting({ colors: [...lighting.colors, nextColor] });
  };

  const removeStop = (index: number) => {
    if (lighting.colors.length <= 1) return;
    updateLighting({ colors: lighting.colors.filter((_, idx) => idx !== index) });
  };

  const handleCommitLighting = async () => {
    setCommittingLight(true);
    try {
      await onCommitLighting(lighting);
    } finally {
      setCommittingLight(false);
    }
  };

  const handleCommitVibration = async () => {
    setCommittingVib(true);
    try {
      await onCommitMapping(mapping);
    } finally {
      setCommittingVib(false);
    }
  };

  const handleFireRumble = async () => {
    setRumbling(true);
    try {
      await api.testRumble({
        leftGrip: vib.gripLeftStrength,
        rightGrip: vib.gripRightStrength,
        leftTrigger: vib.triggerLeftStrength,
        rightTrigger: vib.triggerRightStrength,
        durationMs: burstMs,
      });
      onToast(
        `Rumble burst fired (${burstMs} ms · LG ${vib.gripLeftStrength}% / RG ${vib.gripRightStrength}% / LT ${vib.triggerLeftStrength}% / RT ${vib.triggerRightStrength}%)`,
        'ok',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Rumble test burst failed', 'err');
    } finally {
      setRumbling(false);
    }
  };

  const handleStopRumble = async () => {
    setRumbling(true);
    try {
      await api.testRumble({
        leftGrip: 0,
        rightGrip: 0,
        leftTrigger: 0,
        rightTrigger: 0,
        durationMs: 0,
      });
      onToast('All vibration motors stopped', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to stop motors', 'err');
    } finally {
      setRumbling(false);
    }
  };

  const previewBackground = (() => {
    if (lighting.effect === 'off' || lighting.colors.length === 0) {
      return '#1e293b';
    }
    const hexStops = lighting.colors.map(rgbToHex);
    if (lighting.effect === 'solid' || hexStops.length === 1) {
      return hexStops[0];
    }
    return `linear-gradient(90deg, ${hexStops.join(', ')})`;
  })();

  const previewOpacity = lighting.effect === 'off' ? 0.35 : Math.max(0.18, lighting.brightness / 100);

  return (
    <div className="grid-split-even">
      {/* Left Panel: Controller RGB Lighting (LGHT ramId=4) */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <span className="panel-code">LGHT · ramId=4</span>
            <h2 className="panel-title">Controller RGB Lighting</h2>
          </div>
          <span className={`chip ${lighting.effect === 'off' ? '' : 'chip-cobalt'}`}>
            {lighting.effect.toUpperCase()}
          </span>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Effect Selector */}
          <div className="field">
            <span className="field-label">Lighting Effect Mode</span>
            <div className="seg" role="group" aria-label="Lighting effect mode" style={{ flexWrap: 'wrap' }}>
              {EFFECTS.map((eff) => (
                <button
                  key={eff.id}
                  type="button"
                  className={`seg-btn ${lighting.effect === eff.id ? 'active' : ''}`}
                  style={{ flex: 1, minWidth: 72 }}
                  onClick={() => updateLighting({ effect: eff.id })}
                >
                  {eff.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live Preview Swatch Bar */}
          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="field-label">Live Swatch Preview</span>
              <span className="mono num" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                {lighting.effect === 'off'
                  ? 'OUTPUT OFF'
                  : `${lighting.colors.length} STOP${lighting.colors.length > 1 ? 'S' : ''} · ${lighting.brightness}% LUM`}
              </span>
            </div>
            <div
              style={{
                height: 30,
                borderRadius: 'var(--radius-xs)',
                border: '1px solid var(--rule-strong)',
                background: '#0f172a',
                overflow: 'hidden',
                position: 'relative',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  background: previewBackground,
                  opacity: previewOpacity,
                  transition: 'opacity 120ms, background 120ms',
                }}
              />
            </div>
          </div>

          {/* Brightness & Speed Sliders */}
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="field-label">Brightness</span>
                <span className="mono num" style={{ fontSize: 11 }}>
                  {lighting.brightness}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={lighting.brightness}
                onChange={(e) => updateLighting({ brightness: Number(e.target.value) })}
              />
            </div>

            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="field-label">Animation Speed</span>
                <span className="mono num" style={{ fontSize: 11 }}>
                  {lighting.speed}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={lighting.speed}
                onChange={(e) => updateLighting({ speed: Number(e.target.value) })}
              />
            </div>
          </div>

          {/* Vibration-Sync Toggle */}
          <div className="field-row" style={{ borderTop: '1px solid var(--rule-subtle)', paddingTop: 10 }}>
            <div>
              <div className="field-label">Vibration-Sync Lighting</div>
              <div className="field-hint">Modulate LED intensity dynamically with grip rumble envelope</div>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={lighting.vibrationSync}
                onChange={(e) => updateLighting({ vibrationSync: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>

          {/* Multi-Color Stops Editor */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="field-label">RGB Color Stops ({lighting.colors.length}/4)</span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={lighting.colors.length >= 4}
                onClick={addStop}
              >
                <Plus size={12} />
                Add Stop
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {lighting.colors.map((stop, idx) => {
                const hex = rgbToHex(stop);
                return (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '6px 9px',
                      border: '1px solid var(--rule-subtle)',
                      borderRadius: 'var(--radius-xs)',
                      background: 'var(--surface-subtle)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="mono num" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                        S{idx + 1}
                      </span>
                      <input
                        type="color"
                        aria-label={`Color stop ${idx + 1}`}
                        value={hex}
                        onChange={(e) => updateStop(idx, e.target.value)}
                        style={{
                          width: 28,
                          height: 22,
                          padding: 0,
                          border: '1px solid var(--rule-strong)',
                          borderRadius: 'var(--radius-xs)',
                          background: 'transparent',
                          cursor: 'pointer',
                        }}
                      />
                      <span className="chip mono num" style={{ fontSize: 11 }}>
                        {hex}
                      </span>
                      <span className="mono num" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
                        rgb({stop.r}, {stop.g}, {stop.b})
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={lighting.colors.length <= 1}
                      onClick={() => removeStop(idx)}
                      aria-label={`Remove stop ${idx + 1}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Curated Architectural Presets */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Palette size={12} />
              Curated Presets
            </span>
            <div className="grid-2" style={{ gap: 6 }}>
              {ARCHITECTURAL_PRESETS.map((preset) => (
                <button
                  key={preset.name}
                  type="button"
                  className="btn btn-sm"
                  style={{ justifyContent: 'space-between' }}
                  onClick={() =>
                    updateLighting({
                      effect: preset.effect,
                      colors: preset.colors.map((c) => ({ ...c })),
                    })
                  }
                >
                  <span>{preset.name}</span>
                  <span style={{ display: 'inline-flex', gap: 3 }}>
                    {preset.colors.map((c, i) => (
                      <span
                        key={i}
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: 1,
                          border: '1px solid rgba(15,23,42,0.2)',
                          background: rgbToHex(c),
                          display: 'inline-block',
                        }}
                      />
                    ))}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Apply Lighting Button */}
          <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={committingLight}
              onClick={handleCommitLighting}
            >
              <Save size={14} />
              {committingLight ? 'Applying LGHT…' : 'Apply Lighting to Hardware (0xA4)'}
            </button>
          </div>
        </div>
      </section>

      {/* Right Panel: 4-Motor Grip & Trigger Vibration + Rumble Test Bench */}
      <section className="panel">
        <div className="panel-head">
          <div className="panel-head-left">
            <span className="panel-code">VIB-4CH</span>
            <h2 className="panel-title">4-Motor Vibration &amp; Rumble Bench</h2>
          </div>
          <span className="chip mono num">
            {vib.gripLeftStrength}/{vib.gripRightStrength}/{vib.triggerLeftStrength}/{vib.triggerRightStrength}%
          </span>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {hasVcmConflict && (
            <div className="banner warn" role="alert">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <strong>VCM Mutual Exclusion:</strong> One or both VCM force-feedback trigger scenes are active.
                Set Trigger Vibration Bind Mode to <span className="mono">None</span> to avoid contention on trigger actuators.
              </div>
            </div>
          )}

          {/* 4-Motor Strength Sliders */}
          <div className="grid-2" style={{ gap: 12 }}>
            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="field-label">Left Grip Motor</span>
                <span className="mono num" style={{ fontSize: 11 }}>
                  {vib.gripLeftStrength}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={vib.gripLeftStrength}
                onChange={(e) => updateVibration({ gripLeftStrength: Number(e.target.value) })}
              />
            </div>

            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="field-label">Right Grip Motor</span>
                <span className="mono num" style={{ fontSize: 11 }}>
                  {vib.gripRightStrength}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={vib.gripRightStrength}
                onChange={(e) => updateVibration({ gripRightStrength: Number(e.target.value) })}
              />
            </div>

            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="field-label">Left Trigger Motor</span>
                <span className="mono num" style={{ fontSize: 11 }}>
                  {vib.triggerLeftStrength}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={vib.triggerLeftStrength}
                onChange={(e) => updateVibration({ triggerLeftStrength: Number(e.target.value) })}
              />
            </div>

            <div className="field">
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="field-label">Right Trigger Motor</span>
                <span className="mono num" style={{ fontSize: 11 }}>
                  {vib.triggerRightStrength}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={vib.triggerRightStrength}
                onChange={(e) => updateVibration({ triggerRightStrength: Number(e.target.value) })}
              />
            </div>
          </div>

          {/* Trigger Vibration Bind Mode */}
          <div className="field">
            <span className="field-label">Trigger Vibration Bind Mode</span>
            <div className="seg" role="group" aria-label="Trigger vibration bind mode" style={{ flexWrap: 'wrap' }}>
              {BIND_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`seg-btn ${vib.triggerBindMode === m.id ? 'active' : ''}`}
                  style={{ flex: 1, minWidth: 96 }}
                  onClick={() => updateVibration({ triggerBindMode: m.id })}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <span className="field-hint">
              Native uses XInput impulse triggers; Follow Grip mirrors main rumble motors to LT/RT.
            </span>
          </div>

          {/* Sync Lighting with Vibration */}
          <div className="field-row" style={{ borderTop: '1px solid var(--rule-subtle)', paddingTop: 10 }}>
            <div>
              <div className="field-label">Sync Lighting with Vibration</div>
              <div className="field-hint">Link slot mapping vibration telemetry with onboard RGB pulse</div>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={vib.syncWithRgb}
                onChange={(e) => updateVibration({ syncWithRgb: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>

          {/* Interactive Rumble Test Bench */}
          <div
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--rule)',
              borderRadius: 'var(--radius-xs)',
              padding: '11px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                <Vibrate size={14} style={{ color: 'var(--vermilion)' }} />
                Interactive Rumble Test Bench
              </span>
              <span className="mono num" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                4-CH LIVE PULSE
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div className="seg" role="group" aria-label="Rumble burst duration">
                {BURST_DURATIONS.map((ms) => (
                  <button
                    key={ms}
                    type="button"
                    className={`seg-btn mono num ${burstMs === ms ? 'active' : ''}`}
                    onClick={() => setBurstMs(ms)}
                  >
                    {ms} ms
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-armed"
                  disabled={rumbling}
                  onClick={handleFireRumble}
                >
                  <Play size={12} />
                  Fire Test Burst
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={rumbling}
                  onClick={handleStopRumble}
                >
                  <Square size={12} />
                  Stop Motors
                </button>
              </div>
            </div>
          </div>

          {/* Commit Vibration Button */}
          <div style={{ borderTop: '1px solid var(--rule)', paddingTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={committingVib}
              onClick={handleCommitVibration}
            >
              <Save size={14} />
              {committingVib ? 'Writing 0xA4…' : 'Write Vibration Config (0xA4)'}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
